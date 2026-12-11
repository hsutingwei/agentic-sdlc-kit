// asdk doctor: does this project still agree with itself?
//
// `asdk health` asks whether recording works on this machine. This asks about
// the project: its settings, the rules its agents read, and what was left lying
// around. Each check is ok, warn or fail; only a fail makes the exit status 1,
// since a warning can be the state someone wants.
//
// `--fix` mends the three things that have one right answer and lose nothing:
// the registry entry, the block of project facts, and deny rules that are
// missing. Everything else is said and left to the person.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findCommand } from '../../core/command.mjs';
import { AsdkError } from '../../core/errors.mjs';
import { repoInfo, tryGit } from '../../core/git.mjs';
import { matchesGlob } from '../../core/glob.mjs';
import { childValues, insertChild, JsonTextError } from '../../core/json-text.mjs';
import { integrationBranch, PROJECT_FILE, readProjectSettings } from '../../core/project.mjs';
import { ensureRegistered } from '../../collector/lib/registry.mjs';
import { loadTasks } from '../../collector/lib/tasks.mjs';
import { frontmatter, readField } from '../../adapters/claude-code/agents.mjs';
import { HOOK_EVENTS, inspectHooks } from '../../adapters/claude-code/install.mjs';
import { validateContract } from '../../core/validate.mjs';
import { loadImplementConfig } from '../../orchestration/lib/implement-config.mjs';
import { listWorktrees } from '../../orchestration/lib/worktree.mjs';
import { denySyncCheck, referencesCheck } from '../gate/checks.mjs';
import { loadGateConfig } from '../gate/gate.mjs';
import { loadRiskPaths, RISK_FILE } from '../gate/risk.mjs';
import { projectFiles } from './detect.mjs';
import { findFacts, renderFacts, settingsOf, withFacts } from './facts.mjs';

const TEMPLATES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates');
const DAY_MS = 24 * 60 * 60 * 1000;
export const OPEN_TOO_LONG_DAYS = 7;
const LF = String.fromCharCode(10);
const CRLF = String.fromCharCode(13, 10);
const slashed = (file) => file.split(path.sep).join('/');
const MANAGERS = ['npm', 'pnpm', 'yarn'];
const isPattern = (text) => text.includes('*') || text.includes('?');

/** The first line of what a usage or rule error says, or the error itself when it is not ours. */
function said(run) {
  try {
    return { value: run() };
  } catch (err) {
    if (!(err instanceof AsdkError)) throw err;
    return { error: err.message };
  }
}

/** What is wrong with a step that runs a command of the project, or null. */
function stepFault(step, { top, env, files, scripts }) {
  const [cmd, ...args] = step.run;
  if (MANAGERS.includes(cmd) && args[0] === 'run') {
    if (scripts === null) return 'there is no package.json to run it from';
    return typeof scripts[args[1]] === 'string' ? null : `package.json has no script "${args[1]}"`;
  }
  if (cmd === 'node') {
    const named = args.filter((arg) => !arg.startsWith('-'));
    for (const name of named) {
      if (isPattern(name) ? !files.some((file) => matchesGlob(file, name)) : !existsSync(path.join(top, name))) return isPattern(name) ? `no file matches ${name}` : `${name} does not exist`;
    }
    return null;
  }
  return findCommand(cmd, { env, cwd: top }) ? null : `"${cmd}" is not found on this machine`;
}

/**
 * @param {{ cwd: string, fix?: boolean, now?: Date }} options
 * @returns {{ top: string | null, checks: Array<{ name: string, status: 'ok' | 'warn' | 'fail', detail: string, fixed?: true }> }}
 */
export function runDoctor(env, { cwd, fix = false, now = new Date() }) {
  const checks = [];
  const add = (status) => (name, detail, extra = {}) => checks.push({ name, status, detail, ...extra });
  const ok = add('ok');
  const warn = add('warn');
  const fail = add('fail');

  const repo = repoInfo(cwd, env);
  if (!repo) {
    fail('project', 'not inside a git repository');
    return { top: null, checks };
  }
  const top = path.basename(repo.commonDir) === '.git' ? path.dirname(repo.commonDir) : repo.toplevel;
  const at = (file) => path.join(top, file);
  const read = (file) => (existsSync(at(file)) ? readFileSync(at(file), 'utf8') : null);

  // 1. Who the project is, and whether this machine knows where it is.
  const own = said(() => readProjectSettings(top));
  if (own.error) {
    fail('project', own.error);
    return { top, checks };
  }
  if (!own.value) {
    fail('project', `no ${slashed(PROJECT_FILE)}: the project does not say who it is; run "asdk init"`);
    return { top, checks };
  }
  const { id } = own.value;
  const known = said(() => ensureRegistered(env, top));
  if (known.error) fail('project', known.error);
  else if (known.value?.conflict) fail('project', `the id "${id}" is registered on this machine for another folder (${known.value.conflict}); give one of the two another id, or remove that entry with "asdk project remove ${id}"`);
  else if (known.value.id !== id) warn('project', `this folder is registered as "${known.value.id}", and its own file says "${id}"; records are kept under "${known.value.id}"`);
  else ok('project', `${id}, registered for this folder`);
  const projectId = known.value?.id ?? id;

  // 2. The branch that integrates: there, and named in one place.
  const integration = integrationBranch(top);
  let gatesRaw = null;
  try {
    gatesRaw = JSON.parse(read('.asdk/gates.json') ?? 'null');
  } catch {
    // Said by the next check.
  }
  if (!tryGit(['rev-parse', '--verify', '-q', `refs/heads/${integration}`], { cwd: top, env }).ok) fail('integration branch', `the branch "${integration}" does not exist`);
  else if (own.value.integration_branch && typeof gatesRaw?.integration_branch === 'string' && gatesRaw.integration_branch !== integration) {
    fail('integration branch', `${slashed(PROJECT_FILE)} says "${integration}" and .asdk/gates.json says "${gatesRaw.integration_branch}"; take it out of .asdk/gates.json`);
  } else ok('integration branch', integration);

  // 3. The gates can be read, and every step of the project's own can be started.
  const files = projectFiles(top, env);
  let scripts = null;
  try {
    scripts = JSON.parse(read('package.json') ?? 'null')?.scripts ?? (existsSync(at('package.json')) ? {} : null);
  } catch {
    scripts = {};
  }
  const hasGates = existsSync(at('.asdk/gates.json'));
  if (!hasGates) ok('gates', 'none: the project records and has no gates ("asdk init --level gate" adds them)');
  else {
    const gates = said(() => loadGateConfig(top));
    if (gates.error) fail('gates', gates.error);
    else {
      const faults = new Map();
      for (const [name, gate] of Object.entries(gates.value.gates)) {
        for (const step of gate.steps) {
          if (!step.run) continue;
          const fault = stepFault(step, { top, env, files, scripts });
          if (fault) faults.set(`${step.name}: ${fault}`, [...(faults.get(`${step.name}: ${fault}`) ?? []), name]);
        }
      }
      const missing = [...faults].filter(([text]) => !text.endsWith('on this machine'));
      const absent = [...faults].filter(([text]) => text.endsWith('on this machine'));
      const list = (entries) => entries.map(([text, names]) => `${text} (${names.join(', ')})`).join('; ');
      if (missing.length) fail('gates', `a step cannot run: ${list(missing)}`);
      else if (absent.length) warn('gates', `a step names a command that is not here: ${list(absent)}`);
      else ok('gates', `${Object.keys(gates.value.gates).join(', ')}; every step can be started`);
    }
  }

  // 4. A risk rule that matches no file protects nothing, and may be out of date.
  if (existsSync(at(RISK_FILE))) {
    const rules = said(() => loadRiskPaths(top));
    if (rules.error) fail('risk paths', rules.error);
    else {
      const idle = rules.value.filter((rule) => !files.some((file) => rule.paths.some((glob) => matchesGlob(file, glob))));
      if (idle.length) warn('risk paths', `${idle.length} of ${rules.value.length} rule(s) match no file: ${idle.map((rule) => rule.paths.join(', ')).join('; ')}`);
      else ok('risk paths', `${rules.value.length} rule(s), each matches a file`);
    }
  }

  // 5. The facts an agent reads are the ones the settings say.
  const rules = read('AGENTS.md');
  const facts = said(() => (rules === null ? null : findFacts(rules)));
  if (rules === null) fail('agent rules', 'no AGENTS.md; run "asdk init"');
  else if (facts.error) fail('agent rules', `AGENTS.md: ${facts.error}`);
  else if (!facts.value) fail('agent rules', 'AGENTS.md has no project facts; run "asdk init", which adds them and leaves the rest');
  else {
    const fresh = said(() => renderFacts(settingsOf(top)));
    if (fresh.error) fail('agent rules', `the project facts cannot be written: ${fresh.error}`);
    else {
      const wanted = rules.includes(CRLF) ? fresh.value.split(LF).join(CRLF) : fresh.value;
      if (rules.slice(facts.value.from, facts.value.to) === wanted) ok('agent rules', 'the project facts in AGENTS.md are what the settings say');
      else if (fix) {
        writeFileSync(at('AGENTS.md'), withFacts(rules, wanted));
        ok('agent rules', 'the project facts in AGENTS.md were written again from the settings', { fixed: true });
      } else fail('agent rules', 'the project facts in AGENTS.md are not what the settings say; "asdk doctor --fix" writes them again');
    }
  }

  // 6. Claude Code reads AGENTS.md by itself only when there is no CLAUDE.md.
  const claude = read('CLAUDE.md');
  if (claude === null) ok('claude code', 'no CLAUDE.md, so Claude Code reads AGENTS.md itself');
  else if (claude.split(/\r?\n/).some((line) => ['@AGENTS.md', '@./AGENTS.md'].includes(line.trim()))) ok('claude code', 'CLAUDE.md imports AGENTS.md');
  else fail('claude code', 'CLAUDE.md does not import AGENTS.md, so Claude Code does not read the rules; add a line "@AGENTS.md"');

  // 7. Deny rules, where the project has gates to protect.
  if (hasGates) {
    const template = JSON.parse(readFileSync(path.join(TEMPLATES, 'settings.json'), 'utf8')).permissions.deny;
    const settings = read('.claude/settings.json');
    if (settings === null) warn('deny rules', 'no .claude/settings.json: nothing keeps an agent from the things the kit asks it not to do; "asdk init" writes one');
    else {
      try {
        const has = childValues(settings, ['permissions', 'deny']);
        const missing = template.filter((rule) => !(has ?? []).some((child) => child.value === rule));
        const nested = denySyncCheck({ cwd: top, env });
        if (missing.length && fix) {
          let text = settings;
          if (childValues(text, ['permissions']) === null) text = insertChild(text, [], { key: 'permissions', value: { deny: missing } }).text;
          else if (has === null) text = insertChild(text, ['permissions'], { key: 'deny', value: missing }).text;
          else for (const rule of missing) text = insertChild(text, ['permissions', 'deny'], { value: rule }).text;
          writeFileSync(at('.claude/settings.json'), text);
          ok('deny rules', `${missing.length} deny rule(s) were added to .claude/settings.json`, { fixed: true });
        } else if (missing.length) warn('deny rules', `.claude/settings.json lacks ${missing.length} of the kit's deny rule(s): ${missing.join(', ')}`);
        else if (nested.status !== 0) warn('deny rules', nested.output.split(LF).join(' '));
        else ok('deny rules', nested.output);
      } catch (err) {
        if (!(err instanceof JsonTextError)) throw err;
        warn('deny rules', `.claude/settings.json is not plain JSON (${err.message}), so its deny rules cannot be read`);
      }
    }
  }

  // 8. A path an agent is told about and that is not there sends it looking.
  const references = referencesCheck({ cwd: top, env });
  if (references.status !== 0) fail('paths in agent instructions', references.output.split(LF).join(' | '));
  else ok('paths in agent instructions', references.output);

  // 9. The implementer the flow of a task starts (asdk flow next --implement): its agent, and the report it is shown.
  const implement = said(() => loadImplementConfig(top));
  if (implement.error) fail('implementer', implement.error);
  else {
    const file = `.claude/agents/${implement.value.agent}.md`;
    const agent = read(file);
    const fence = String.fromCharCode(96).repeat(3);
    if (agent === null) ok('implementer', `no ${file}: "asdk flow next --implement" starts an implementer with the kit's own short instructions ("asdk init --level agents" adds an agent)`);
    else {
      const front = frontmatter(agent);
      const name = front ? readField(front.text, 'name') : null;
      const from = agent.indexOf(`${fence}json`);
      const to = from === -1 ? -1 : agent.indexOf(fence, from + 7);
      let example = null;
      try {
        example = to === -1 ? null : JSON.parse(agent.slice(from + 7, to));
      } catch {
        // said below
      }
      const valid = example ? validateContract('agent-report', example) : null;
      if (name !== implement.value.agent) fail('implementer', `${file} names itself "${name ?? ''}" in its frontmatter, and the flow starts the agent "${implement.value.agent}": it would not be found`);
      else if (to === -1) warn('implementer', `${file} shows no example of an agent report: an implementer has to know the format from elsewhere, and a reply that is no report waits for a person`);
      else if (!example) warn('implementer', `the example report in ${file} is not JSON: an implementer that copies it is sent back`);
      else if (!valid.valid) warn('implementer', `the example report in ${file} is not a valid agent report (${valid.errors[0].path} ${valid.errors[0].message}): an implementer that copies it is sent back`);
      else ok('implementer', `${file}, with an example report in the format the kit checks`);
    }
  }

  // 10. Something has to record this clone.
  const all = (report) => !report.error && report.installed.length === HOOK_EVENTS.length;
  if (all(inspectHooks(env, { scope: 'user' }))) ok('hooks', 'in your own Claude Code settings, for every project');
  else if (all(inspectHooks(env, { scope: 'local', project: top }))) ok('hooks', 'in .claude/settings.local.json of this clone');
  else warn('hooks', `no hook records what Claude Code does in this clone; "asdk hooks install --scope local --project ." adds them`);

  // 11. What was left lying around.
  const left = [];
  const worktrees = listWorktrees(env, { projectId, now });
  for (const task of loadTasks(env).values()) {
    if (task.project_id !== projectId || task.status === 'ended') continue;
    const days = Math.floor((now.getTime() - Date.parse(task.started_at)) / DAY_MS);
    if (task.merged_at) left.push(`${task.task_id} is merged and has not ended`);
    else if (days >= OPEN_TOO_LONG_DAYS) left.push(`${task.task_id} has been open for ${days} days`);
  }
  for (const w of worktrees) {
    if (w.state === 'waiting') left.push(`the worktree of ${w.task_id} is merged and waits to be removed`);
    if (w.state === 'kept') left.push(`the worktree of ${w.task_id} is merged and was left: it has ${w.detail}`);
  }
  if (left.length) warn('tasks and worktrees', left.join('; '));
  else ok('tasks and worktrees', 'nothing open for long, nothing left after a merge');

  return { top, checks };
}
