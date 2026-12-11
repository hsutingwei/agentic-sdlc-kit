// asdk init: one command that makes a project ready for agents under the kit.
//
// It adds and never overwrites. A file that is not there is written. A file that
// is there keeps every byte it has: the agent rules get a marked block, the
// permission settings get the deny rules they lack, and settings the project
// already has (gates, risk paths) are left, with a line that says what init
// did not do because of it. The one thing init rewrites is the block of project
// facts, which is its own.
//
// Everything is planned first and written after, so `--dry-run` shows exactly
// what a run would do, and a second run that finds nothing to do changes nothing.
//
// Levels:
//   record  the project says who it is, agents are told to work in tasks, and
//           what happens is recorded
//   gate    also gates, risk paths, deny rules and the whole of the agent rules
//   agents  also an implementer agent the flow of a task can start (asdk flow next
//           --implement), and the skill that verifies on the running application
//           when the project says how it is started

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { usageError } from '../../core/errors.mjs';
import { repoInfo, tryGit } from '../../core/git.mjs';
import { childValues, insertChild, JsonTextError } from '../../core/json-text.mjs';
import { integrationBranch, isBranchName, isProjectId, PROJECT_FILE, readProjectSettings } from '../../core/project.mjs';
import { ensureRegistered } from '../../collector/lib/registry.mjs';
import { frontmatter, setField } from '../../adapters/claude-code/agents.mjs';
import { HOOK_EVENTS, inspectHooks, installHooks } from '../../adapters/claude-code/install.mjs';
import { loadGateConfig } from '../gate/gate.mjs';
import { loadProfiles, resolveRole, selectProfile } from '../profiles/profiles.mjs';
import { loadRiskPaths, RISK_FILE } from '../gate/risk.mjs';
import { loadVerifyConfig } from '../verify/verify.mjs';
import { detectProject } from './detect.mjs';
import { findFacts, renderFacts, withFacts } from './facts.mjs';

const TEMPLATES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates');
export const LEVELS = ['record', 'gate', 'agents'];
export const IMPLEMENTER_FILE = '.claude/agents/implementer.md';
export const VERIFY_SKILL_FILE = '.claude/skills/verify/SKILL.md';
const VERIFY_START = '<!-- asdk:verify:start -->';
const VERIFY_END = '<!-- asdk:verify:end -->';
export const RULES_START = '<!-- asdk:rules:start -->';
export const RULES_END = '<!-- asdk:rules:end -->';
const RECORD_SECTIONS = ['Safety boundaries', 'Tasks'];
const LOCAL_SETTINGS = '.claude/settings.local.json';
const LF = String.fromCharCode(10);
const CRLF = String.fromCharCode(13, 10);
const slashed = (file) => file.split(path.sep).join('/');
const json = (value) => `${JSON.stringify(value, null, 2)}${LF}`;
/** Whether a settings file says what init would write: then it is init's own, and a second run has nothing to say about it. */
const says = (text, value) => {
  try {
    return JSON.stringify(JSON.parse(text)) === JSON.stringify(value);
  } catch {
    return false;
  }
};

/** A text with the line ends of `like`, so that what is added to a file reads as the file does. */
const inLineEndsOf = (like, text) => (like.includes(CRLF) ? text.split(LF).join(CRLF) : text);

/**
 * The agent rules template in its parts: what stands before the first section, the
 * sections by their titles, and what stands after the facts (the notes a person writes).
 */
export function templateParts(text = readFileSync(path.join(TEMPLATES, 'AGENTS.md'), 'utf8')) {
  const at = findFacts(text);
  if (!at) throw new Error('the agent rules template has no place for the project facts');
  const lines = text.slice(0, at.from).split(LF);
  const starts = lines.map((line, i) => (line.startsWith('## ') ? i : -1)).filter((i) => i !== -1);
  const sections = starts.map((from, n) => ({ title: lines[from].slice(3).trim(), text: `${lines.slice(from, starts[n + 1] ?? lines.length).join(LF).trimEnd()}${LF}` }));
  return { preamble: `${lines.slice(0, starts[0] ?? lines.length).join(LF).trimEnd()}${LF}`, sections, notes: text.slice(at.to).replace(/^\s+/, '') };
}

const sectionsOf = (parts, level) => parts.sections.filter((section) => level !== 'record' || RECORD_SECTIONS.includes(section.title));

/**
 * The implementer agent init writes: the template, with the step that verifies on the running
 * application only when the project has the skill for it, and the model and effort of `role` when one is known.
 */
export function implementerAgent({ verify, role = null, text = readFileSync(path.join(TEMPLATES, 'agents', 'implementer.md'), 'utf8') }) {
  const lines = text.split(LF);
  const from = lines.indexOf(VERIFY_START);
  const to = lines.indexOf(VERIFY_END);
  if (from === -1 || to < from) throw new Error('the implementer agent template has no marked step for the verify skill');
  let out = [...lines.slice(0, from), ...(verify ? lines.slice(from + 1, to) : []), ...lines.slice(to + 1)].join(LF);
  if (role) {
    const front = frontmatter(out);
    out = out.slice(0, front.start) + setField(setField(front.text, 'model', role.model, front.eol), 'effort', role.effort, front.eol) + out.slice(front.end);
  }
  return out;
}

/** The gate settings init writes for a project, from what it could tell about it. */
export function gatesFor(found) {
  const run = (script) => [found.manager, 'run', script];
  const own = [];
  if (found.scripts.lint) own.push({ name: 'lint', kind: 'lint', run: run(found.scripts.lint) });
  if (found.scripts.typecheck) own.push({ name: 'type check', kind: 'static', run: run(found.scripts.typecheck) });
  if (found.scripts.build) own.push({ name: 'build', kind: 'build', run: run(found.scripts.build) });
  const tests = found.scripts.test ? [{ name: 'tests', kind: 'unit', run: run(found.scripts.test) }] : [];
  // node --check reads plain JavaScript only: a project that is built or type-checked may hold what it cannot read.
  const syntax = found.kind === 'node' && !found.scripts.build && !found.scripts.typecheck ? [{ name: 'syntax check', kind: 'lint', builtin: 'syntax-check' }] : [];
  const rules = { name: 'rules from mistakes', kind: 'lint', builtin: 'rules' };
  const fast = [...syntax, rules, ...tests];
  const full = [...syntax, rules, ...own, { name: 'agent references', kind: 'static', builtin: 'references' }, { name: 'deny rules in sync', kind: 'static', builtin: 'deny-sync' }, ...tests];
  const reviewed = { gate: 'G2', reviews: { agent: 1, human: 1 } };
  return {
    schema_version: 1,
    runner_id: 'local',
    merge_policy: { low: { gate: 'G1' }, medium: { gate: 'G2', reviews: { any: 'profile' } }, high: reviewed, critical: reviewed },
    gates: {
      // What a passing gate records on the task is the strongest thing it ran.
      G1: { description: 'Fast gate: what is quick to check.', verifies: tests.length ? 'unit' : 'lint', steps: fast },
      G2: { description: 'Full gate: G1, the checks of the project and of its agent configuration.', verifies: tests.length ? 'unit' : found.scripts.build ? 'build' : 'static', steps: full },
      G3: { description: 'Release gate: a clean working tree, then everything G2 runs, on the commit to be pushed.', steps: [{ name: 'clean tree', kind: 'static', builtin: 'clean-tree' }, ...full] },
    },
  };
}

/** The risk rules every project has: the kit's own files, what is installed, what the server runs. */
export function risksFor(found) {
  const rules = [{ paths: ['.asdk/**', '.claude/**', 'AGENTS.md', 'CLAUDE.md'], risk: 'high', reason: 'gates, risk rules, agent rules and permissions' }];
  if (found.kind === 'node') rules.push({ paths: ['package.json', ...(found.lock_file ? [found.lock_file] : [])], risk: 'medium', reason: 'dependencies and scripts' });
  if (found.ci.length) rules.push({ paths: found.ci, risk: 'medium', reason: 'what the server runs' });
  return { schema_version: 1, rules };
}

/** A project id from a folder name, or null when none can be made of it. */
export function idFromName(name) {
  const id = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+|-+$/g, '');
  return isProjectId(id) ? id : null;
}

const importsRules = (text) => text.split(/\r?\n/).some((line) => ['@AGENTS.md', '@./AGENTS.md'].includes(line.trim()));

/**
 * What init would do in the project `cwd` is in. Nothing is written.
 *
 * @returns {{ top: string, id: string, integration: string, level: string, found: object,
 *             actions: Array<{ file: string, does: 'write' | 'add' | 'keep' | 'skip', what: string, content?: string, effect?: string }>,
 *             hooks: { does: 'install' | 'keep' | 'skip', why?: string }, todo: string[] }}
 */
export function planInit(env, { cwd, id: wantedId, integration: wantedBranch, level = 'gate', hooks = true }) {
  if (!LEVELS.includes(level)) throw usageError(`--level must be one of: ${LEVELS.join(', ')}`);
  const repo = repoInfo(cwd, env);
  if (!repo) throw usageError('asdk init runs inside a git repository; run "git init" first');
  if (path.basename(repo.commonDir) !== '.git' || path.resolve(path.dirname(repo.commonDir)) !== path.resolve(repo.toplevel)) {
    throw usageError('asdk init runs in the main checkout of a project, not in one of its worktrees');
  }
  const top = repo.toplevel;
  const at = (file) => path.join(top, file);
  const read = (file) => (existsSync(at(file)) ? readFileSync(at(file), 'utf8') : null);
  const found = detectProject(top, env);
  const own = readProjectSettings(top);
  const actions = [];
  const todo = [];

  // Who the project is, and which branch integrates.
  if (wantedId !== undefined && !isProjectId(wantedId)) throw usageError(`--id must be lowercase letters, digits and -, starting with a letter (got "${wantedId}")`);
  if (own && wantedId !== undefined && wantedId !== own.id) throw usageError(`the project already says it is "${own.id}" (${slashed(PROJECT_FILE)})`);
  const id = own?.id ?? wantedId ?? idFromName(path.basename(top));
  if (!id) throw usageError(`no project id can be made of the folder name "${path.basename(top)}"; give one with --id`);
  if (wantedBranch !== undefined && !isBranchName(wantedBranch)) throw usageError(`--integration must be a branch name (got "${wantedBranch}")`);
  if (own?.integration_branch && wantedBranch !== undefined && wantedBranch !== own.integration_branch) {
    throw usageError(`the project already integrates on "${own.integration_branch}" (${slashed(PROJECT_FILE)})`);
  }
  const integration = own ? integrationBranch(top) : (wantedBranch ?? (found.has_dev ? 'dev' : found.branch));
  if (!integration) throw usageError('no branch is checked out, so the branch that integrates cannot be told; give it with --integration');
  if (!tryGit(['rev-parse', '--verify', '-q', `refs/heads/${integration}`], { cwd: top, env }).ok) throw usageError(`the branch "${integration}" does not exist; create it, or give another with --integration`);

  // The hooks that record: the person's own when they have them, else this clone's.
  let hook = { does: 'skip', why: '--no-hooks' };
  if (hooks) {
    const all = (report) => !report.error && report.installed.length === HOOK_EVENTS.length;
    if (all(inspectHooks(env, { scope: 'user' }))) hook = { does: 'keep', why: 'the hooks are in your own Claude Code settings, for every project' };
    else if (all(inspectHooks(env, { scope: 'local', project: top }))) hook = { does: 'keep', why: `the hooks are in ${LOCAL_SETTINGS} of this clone` };
    else hook = { does: 'install' };
  }
  const localHooks = hook.does === 'install' || (hook.does === 'keep' && hook.why.includes(LOCAL_SETTINGS));

  if (own) actions.push({ file: slashed(PROJECT_FILE), does: 'keep', what: 'who the project is' });
  else {
    actions.push({
      file: slashed(PROJECT_FILE),
      does: 'write',
      what: 'who the project is',
      content: json({ schema_version: 1, id, integration_branch: integration, ...(localHooks ? { worktree_copy_files: [LOCAL_SETTINGS] } : {}) }),
    });
  }

  // A clone's own hook settings are not the project's.
  if (localHooks && !tryGit(['check-ignore', '-q', LOCAL_SETTINGS], { cwd: top, env }).ok) {
    const text = read('.gitignore');
    const line = `${LOCAL_SETTINGS}${LF}`;
    if (text === null) actions.push({ file: '.gitignore', does: 'write', what: 'this clone\'s hook settings stay out of git', content: line });
    else actions.push({ file: '.gitignore', does: 'add', what: 'this clone\'s hook settings stay out of git', content: `${text}${text === '' || text.endsWith(LF) ? '' : inLineEndsOf(text, LF)}${inLineEndsOf(text, line)}` });
  }

  // Settings of the gate level: the project's own are left as they are.
  let gates = null;
  let risks = null;
  if (level !== 'record') {
    if (existsSync(at('.asdk/gates.json'))) {
      gates = loadGateConfig(top);
      if (says(read('.asdk/gates.json'), gatesFor(found))) actions.push({ file: '.asdk/gates.json', does: 'keep', what: 'gates and merge policy' });
      else actions.push({ file: '.asdk/gates.json', does: 'skip', what: 'gates and merge policy', effect: 'the gates are the project\'s own: no step and no merge policy of init was added' });
    } else {
      gates = gatesFor(found);
      actions.push({ file: '.asdk/gates.json', does: 'write', what: 'gates and merge policy', content: json(gates) });
      if (found.kind !== 'node') todo.push('This is not a kind of project init can read (it knows Node projects), so the gates have no step of the project\'s own. Add its checks, its tests and its build to .asdk/gates.json.');
      else if (!found.scripts.test) todo.push('No test command was found in package.json. Add a step of kind "unit" to the gates in .asdk/gates.json: without one the gates check little.');
    }
    if (existsSync(at(RISK_FILE))) {
      risks = loadRiskPaths(top);
      if (says(read(slashed(RISK_FILE)), risksFor(found))) actions.push({ file: slashed(RISK_FILE), does: 'keep', what: 'paths that raise the risk' });
      else actions.push({ file: slashed(RISK_FILE), does: 'skip', what: 'paths that raise the risk', effect: 'the risk rules are the project\'s own: init\'s rules for the kit\'s files, the package files and the CI settings were not added' });
    } else {
      const written = risksFor(found);
      risks = written.rules;
      actions.push({ file: slashed(RISK_FILE), does: 'write', what: 'paths that raise the risk', content: json(written) });
      todo.push(`Name the paths of this project where a mistake is costly in ${slashed(RISK_FILE)}: changes to a database, public interfaces, deployment. The rules written are only those every project has.`);
    }
    if (existsSync(at('.asdk/rules.json'))) actions.push({ file: '.asdk/rules.json', does: 'keep', what: 'rules from mistakes' });
    else actions.push({ file: '.asdk/rules.json', does: 'write', what: 'rules from mistakes (none yet)', content: json({ schema_version: 1, rules: [] }) });

    // Deny rules: the ones the project's settings lack are added to them, every other byte stays.
    const template = JSON.parse(readFileSync(path.join(TEMPLATES, 'settings.json'), 'utf8'));
    const settings = read('.claude/settings.json');
    const what = 'what an agent is not let do (deny rules)';
    if (settings === null) actions.push({ file: '.claude/settings.json', does: 'write', what, content: json(template) });
    else {
      try {
        const has = childValues(settings, ['permissions', 'deny']);
        const missing = template.permissions.deny.filter((rule) => !(has ?? []).some((child) => child.value === rule));
        if (missing.length === 0) actions.push({ file: '.claude/settings.json', does: 'keep', what });
        else {
          let text = settings;
          if (childValues(text, ['permissions']) === null) text = insertChild(text, [], { key: 'permissions', value: { deny: missing } }).text;
          else if (has === null) text = insertChild(text, ['permissions'], { key: 'deny', value: missing }).text;
          else for (const rule of missing) text = insertChild(text, ['permissions', 'deny'], { value: rule }).text;
          actions.push({ file: '.claude/settings.json', does: 'add', what: `${what}: ${missing.length} added`, content: text });
        }
      } catch (err) {
        if (!(err instanceof JsonTextError)) throw err;
        actions.push({ file: '.claude/settings.json', does: 'skip', what, effect: `the file is not plain JSON (${err.message}), so no deny rule was added to it` });
        todo.push('Add the deny rules of governance/templates/settings.json to .claude/settings.json by hand: init could not read the file.');
      }
    }
  }

  // What the flow of a task starts: an implementer agent, and the skill it verifies with.
  if (level === 'agents') {
    // The skill starts the application as .asdk/verify.json says. Without that file it names a path that is not there.
    const canVerify = existsSync(at('.asdk/verify.json'));
    const skill = 'the skill that verifies on the running application';
    if (existsSync(at(VERIFY_SKILL_FILE))) actions.push({ file: VERIFY_SKILL_FILE, does: 'keep', what: skill });
    else if (canVerify) actions.push({ file: VERIFY_SKILL_FILE, does: 'write', what: skill, content: readFileSync(path.join(TEMPLATES, 'skills', 'verify', 'SKILL.md'), 'utf8') });
    else actions.push({ file: VERIFY_SKILL_FILE, does: 'skip', what: skill, effect: 'the project has no .asdk/verify.json, which says how the application is started: the skill was not added, and the implementer agent is not told to use it' });

    const agent = 'the implementer agent the flow of a task starts';
    if (existsSync(at(IMPLEMENTER_FILE))) actions.push({ file: IMPLEMENTER_FILE, does: 'keep', what: agent });
    else {
      // The model and effort of the implementer of the person's plan, when a plan is known. The flow names them again when it starts one.
      let role = null;
      try {
        role = resolveRole(selectProfile(env, loadProfiles(top)).profile, 'implementer', 'low');
      } catch {
        todo.push(`No plan is known, so ${IMPLEMENTER_FILE} has the model of the template. "asdk profile apply --plan <plan>" writes the model and effort of a plan into it; the flow names them itself when it starts an implementer.`);
      }
      actions.push({ file: IMPLEMENTER_FILE, does: 'write', what: agent, content: implementerAgent({ verify: canVerify || existsSync(at(VERIFY_SKILL_FILE)), role }) });
      todo.push(`Read ${IMPLEMENTER_FILE} once: it tells an implementer how to work here. Say in it what is particular to this project, such as how its tests are run.`);
    }
  }

  // The agent rules: the facts are init's own, every other line is the project's.
  const parts = templateParts();
  const facts = renderFacts({ id, integration, gates, risks, scenarios: existsSync(at('.asdk/verify.json')) ? loadVerifyConfig(top).scenarios_dir : null });
  const rules = read('AGENTS.md');
  const wanted = sectionsOf(parts, level);
  if (rules === null) {
    actions.push({ file: 'AGENTS.md', does: 'write', what: 'rules for agents', content: [parts.preamble, ...wanted.map((s) => s.text), facts + LF, parts.notes].join(LF) });
    todo.push('Write what an agent has to know about this project under "Project notes" in AGENTS.md: how to start it, where its tests are, what is easy to get wrong.');
  } else {
    const lines = new Set(rules.split(/\r?\n/).map((line) => line.trimEnd()));
    const missing = wanted.filter((section) => !lines.has(`## ${section.title}`));
    let text = rules;
    if (findFacts(rules)) {
      const added = missing.map((s) => s.text).join(LF);
      const start = findFacts(rules).from;
      if (added) text = rules.slice(0, start) + inLineEndsOf(rules, `${added}${LF}`) + rules.slice(start);
      text = withFacts(text, inLineEndsOf(rules, facts));
    } else {
      const block = [RULES_START, ...missing.map((s) => s.text), facts, RULES_END].join(LF);
      text = `${rules}${rules === '' || rules.endsWith(LF) ? '' : inLineEndsOf(rules, LF)}${inLineEndsOf(rules, `${LF}${block}${LF}`)}`;
    }
    if (text === rules) actions.push({ file: 'AGENTS.md', does: 'keep', what: 'rules for agents' });
    else actions.push({ file: 'AGENTS.md', does: 'add', what: `rules for agents: ${missing.length ? `${missing.map((s) => `"${s.title}"`).join(', ')} and ` : ''}the project facts, in a marked block`, content: text });
  }

  // Claude Code reads AGENTS.md by itself only when there is no CLAUDE.md.
  const claude = read('CLAUDE.md');
  const imports = 'Claude Code reads the rules for agents';
  if (claude === null) actions.push({ file: 'CLAUDE.md', does: 'write', what: imports, content: `@AGENTS.md${LF}` });
  else if (importsRules(claude)) actions.push({ file: 'CLAUDE.md', does: 'keep', what: imports });
  else actions.push({ file: 'CLAUDE.md', does: 'add', what: `${imports}: one line that imports them`, content: `${claude}${claude === '' || claude.endsWith(LF) ? '' : inLineEndsOf(claude, LF)}${inLineEndsOf(claude, `${LF}@AGENTS.md${LF}`)}` });

  if (found.note) todo.push(`${found.note}.`);
  return { top, id, integration, level, found, actions, hooks: hook, todo };
}

/**
 * Does what a plan says. The project file goes first: what follows reads it.
 * @returns {{ written: string[], hooks: object | null, registered: object | null }}
 */
export function applyInit(env, plan) {
  const written = [];
  for (const action of plan.actions) {
    if (action.does !== 'write' && action.does !== 'add') continue;
    const file = path.join(plan.top, action.file);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, action.content);
    written.push(action.file);
  }
  const hooks = plan.hooks.does === 'install' ? installHooks(env, { scope: 'local', project: plan.top }) : null;
  return { written, hooks, registered: ensureRegistered(env, plan.top) };
}
