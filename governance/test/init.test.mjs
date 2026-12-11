// asdk init: one command that makes a project ready, adding and never overwriting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSandbox, git, makeRepo, runAsdk } from '../../test/helpers/sandbox.mjs';
import { readProjectSettings } from '../../core/project.mjs';
import { loadConfig } from '../../collector/lib/registry.mjs';
import { loadTasks, startTask } from '../../collector/lib/tasks.mjs';
import { HOOK_EVENTS, installHooks } from '../../adapters/claude-code/install.mjs';
import { finishWorktree, newWorktree } from '../../orchestration/lib/worktree.mjs';
import { loadGateConfig } from '../gate/gate.mjs';
import { loadRiskPaths } from '../gate/risk.mjs';
import { detectProject } from '../init/detect.mjs';
import { findFacts, renderFacts, settingsOf } from '../init/facts.mjs';
import { applyInit, gatesFor, idFromName, implementerAgent, planInit, risksFor, RULES_END, RULES_START, templateParts } from '../init/init.mjs';
import { recordBrief } from '../gate/brief.mjs';
import { referencedPaths } from '../gate/checks.mjs';
import { runDoctor } from '../init/doctor.mjs';
import { changePlan } from '../../collector/lib/quota.mjs';
import { validateContract } from '../../core/validate.mjs';
import { flowNext } from '../../orchestration/lib/flow-next.mjs';

const LF = String.fromCharCode(10);
const CRLF = String.fromCharCode(13, 10);
const TEST = ["import { test } from 'node:test';", "import assert from 'node:assert/strict';", "import { one } from './index.mjs';", "test('one', () => assert.equal(one, 1));", ''].join(LF);
const TEMPLATE_DENY = JSON.parse(readFileSync(new URL('../templates/settings.json', import.meta.url), 'utf8')).permissions.deny;

function project(t, label, { files = {}, scripts = { test: 'node --test' }, node = true } = {}) {
  const sb = createSandbox(t, label);
  const base = node ? { 'package.json': `${JSON.stringify({ name: 'my-app', type: 'module', scripts }, null, 2)}${LF}`, 'index.mjs': `export const one = 1;${LF}`, 'index.test.mjs': TEST } : { 'README.md': `# a project${LF}` };
  const top = makeRepo(sb, sb.join('我的 專案'), { ...base, ...files });
  const read = (file) => readFileSync(path.join(top, file), 'utf8');
  const init = (options = {}) => {
    const plan = planInit(sb.env, { cwd: top, ...options });
    return { plan, done: applyInit(sb.env, plan) };
  };
  const does = (plan) => Object.fromEntries(plan.actions.map((a) => [a.file, a.does]));
  const commit = (message = 'chore: asdk init') => {
    git(sb, top, 'add', '-A');
    git(sb, top, 'commit', '-q', '-m', message);
  };
  return { sb, top, read, init, does, commit };
}

test('a new Node project: one command writes its settings, rules and hooks, and a task then goes through its gate', (t) => {
  const { sb, top, read, init, does, commit } = project(t, 'init-new', { scripts: { test: 'node --test', lint: 'node -e 0' } });
  const { plan, done } = init({ id: 'my-app' });

  assert.deepEqual([plan.id, plan.integration, plan.level, plan.found.kind, plan.found.manager], ['my-app', 'main', 'gate', 'node', 'npm']);
  assert.deepEqual(does(plan), {
    '.asdk/project.json': 'write',
    '.gitignore': 'write',
    '.asdk/gates.json': 'write',
    '.asdk/risk-paths.json': 'write',
    '.asdk/rules.json': 'write',
    '.claude/settings.json': 'write',
    'AGENTS.md': 'write',
    'CLAUDE.md': 'write',
  });
  assert.deepEqual(done.written, Object.keys(does(plan)));
  assert.deepEqual(readProjectSettings(top), { schema_version: 1, id: 'my-app', integration_branch: 'main', worktree_copy_files: ['.claude/settings.local.json'] });
  assert.deepEqual(loadConfig(sb.env).projects, [{ id: 'my-app', root: top }]);

  const gates = loadGateConfig(top);
  const steps = (name) => gates.gates[name].steps.map((s) => s.name);
  assert.deepEqual(steps('G1'), ['syntax check', 'rules from mistakes', 'tests']);
  assert.deepEqual(steps('G2'), ['syntax check', 'rules from mistakes', 'lint', 'agent references', 'deny rules in sync', 'tests']);
  assert.deepEqual(steps('G3'), ['clean tree', ...steps('G2')]);
  assert.deepEqual(gates.gates.G1.steps.at(-1), { name: 'tests', kind: 'unit', run: ['npm', 'run', 'test'] });
  assert.equal(gates.integration_branch, undefined, 'the branch is named in the project file and nowhere else');
  assert.deepEqual(loadRiskPaths(top).map((r) => [r.risk, r.paths]), [['high', ['.asdk/**', '.claude/**', 'AGENTS.md', 'CLAUDE.md']], ['medium', ['package.json']]]);
  assert.deepEqual(JSON.parse(read('.claude/settings.json')).permissions.deny, TEMPLATE_DENY);
  assert.equal(read('CLAUDE.md'), `@AGENTS.md${LF}`);
  assert.equal(read('.gitignore'), `.claude/settings.local.json${LF}`);
  assert.deepEqual(Object.keys(JSON.parse(read('.claude/settings.local.json')).hooks), HOOK_EVENTS);
  assert.equal(git(sb, top, 'status', '--porcelain', '--', '.claude/settings.local.json').trim(), '', 'this clone\'s hook settings are not offered to git');

  // The rules: every section of the template, the facts of this project, a place for the person's notes.
  const rules = read('AGENTS.md');
  for (const section of templateParts().sections) assert.ok(rules.includes(`## ${section.title}${LF}`), section.title);
  const at = findFacts(rules);
  assert.equal(rules.slice(at.from, at.to), renderFacts(settingsOf(top)));
  assert.ok(rules.includes(`project         my-app${LF}`) && rules.includes('gate G1         syntax check, rules from mistakes, tests'));
  assert.ok(rules.indexOf('## Tasks') < at.from && at.to < rules.indexOf('## Project notes'));
  assert.equal(rules.includes(RULES_START), false, 'a file init writes whole needs no marked block');
  assert.ok(plan.todo.some((line) => line.includes('.asdk/risk-paths.json')) && plan.todo.some((line) => line.includes('Project notes')));

  // A second run finds everything as it would make it, and writes nothing.
  commit();
  const before = Object.keys(does(plan)).map((file) => read(file));
  const again = init({});
  assert.deepEqual(new Set(Object.values(does(again.plan))), new Set(['keep']));
  assert.deepEqual([again.done.written, again.plan.hooks.does, again.plan.todo], [[], 'keep', []]);
  assert.deepEqual(Object.keys(does(plan)).filter((file) => existsSync(path.join(top, file))).map((file) => read(file)), before);
  assert.equal(git(sb, top, 'status', '--porcelain').trim(), '');

  // The gate init wrote runs the project's own test script, on every system.
  startTask(sb.env, { taskId: 'APP-001', cwd: top, type: 'feature', risk: 'low' });
  const wt = newWorktree(sb.env, { taskId: 'APP-001' });
  assert.deepEqual(wt.copied, ['.claude/settings.local.json']);
  writeFileSync(path.join(wt.path, 'two.mjs'), `export const two = 2;${LF}`);
  git(sb, wt.path, 'add', '-A');
  git(sb, wt.path, 'commit', '-q', '-m', 'feat: two');
  const finished = finishWorktree(sb.env, { taskId: 'APP-001' });
  assert.equal(finished.merged, true, JSON.stringify(finished.gate?.summary?.steps));
  assert.deepEqual(finished.gate.summary.steps.map((s) => [s.name, s.result]), [['syntax check', 'pass'], ['rules from mistakes', 'pass'], ['tests', 'pass']]);
});

test('a project that has rules and settings of its own keeps every byte of them', (t) => {
  const ownRules = ['# Our rules', '', 'Ask before you touch the billing code.', ''].join(CRLF);
  const ownClaude = `Use British spelling.${LF}`;
  const ownSettings = `{"permissions":{"allow":["Bash(npm test)"],"deny":["Bash(rm -rf *)","Read(secrets/**)"]},"model":"sonnet"}`;
  const ownGates = `${JSON.stringify({ schema_version: 1, gates: { G1: { verifies: 'unit', steps: [{ name: 'our tests', kind: 'unit', run: ['node', '--test'] }] } } })}${LF}`;
  const { top, read, init, does } = project(t, 'init-own', {
    files: { 'AGENTS.md': ownRules, 'CLAUDE.md': ownClaude, '.claude/settings.json': ownSettings, '.asdk/gates.json': ownGates, '.gitignore': 'node_modules/' },
  });
  const { plan } = init({ id: 'ours' });

  assert.deepEqual(does(plan), {
    '.asdk/project.json': 'write',
    '.gitignore': 'add',
    '.asdk/gates.json': 'skip',
    '.asdk/risk-paths.json': 'write',
    '.asdk/rules.json': 'write',
    '.claude/settings.json': 'add',
    'AGENTS.md': 'add',
    'CLAUDE.md': 'add',
  });
  assert.equal(read('.asdk/gates.json'), ownGates);
  assert.match(plan.actions.find((a) => a.file === '.asdk/gates.json').effect, /the gates are the project's own/);
  assert.equal(read('.gitignore'), `node_modules/${LF}.claude/settings.local.json${LF}`);

  // The rules: what was there, then one marked block, in the file's own line ends.
  const rules = read('AGENTS.md');
  assert.ok(rules.startsWith(ownRules));
  const added = rules.slice(ownRules.length);
  assert.ok(added.startsWith(`${CRLF}${RULES_START}${CRLF}## Safety boundaries${CRLF}`) && added.endsWith(`${RULES_END}${CRLF}`));
  assert.equal(added.split(CRLF).join('').includes(LF), false, 'no line of the block ends otherwise than the file\'s lines do');
  assert.ok(added.includes('gate G1      our tests'), 'the facts are those of the project\'s own gates');
  assert.equal(added.includes('## Project notes'), false, 'the notes are the person\'s, and the file has its own');

  assert.equal(read('CLAUDE.md'), `${ownClaude}${LF}@AGENTS.md${LF}`);

  // The settings: the deny rules it lacked, after its own, with every other byte where it was.
  const settings = read('.claude/settings.json');
  const parsed = JSON.parse(settings);
  assert.deepEqual(parsed.permissions.deny, ['Bash(rm -rf *)', 'Read(secrets/**)', ...TEMPLATE_DENY.filter((rule) => rule !== 'Bash(rm -rf *)')]);
  assert.deepEqual([parsed.permissions.allow, parsed.model], [['Bash(npm test)'], 'sonnet']);
  assert.ok(settings.startsWith('{"permissions":{"allow":["Bash(npm test)"],"deny":["Bash(rm -rf *)","Read(secrets/**)",') && settings.endsWith(']},"model":"sonnet"}'));

  // Again: nothing more to add.
  assert.deepEqual(new Set(Object.values(does(init({}).plan))), new Set(['keep', 'skip']));
  assert.equal(read('AGENTS.md'), rules);
  assert.equal(read('.claude/settings.json'), settings);
});

test('the record level is small, and the gate level can be added to it later', (t) => {
  const { top, read, init, does, commit } = project(t, 'init-levels');
  const { plan } = init({ id: 'my-app', level: 'record' });
  assert.deepEqual(does(plan), { '.asdk/project.json': 'write', '.gitignore': 'write', 'AGENTS.md': 'write', 'CLAUDE.md': 'write' });
  const small = read('AGENTS.md');
  assert.deepEqual(small.split(LF).filter((line) => line.startsWith('## ')), ['## Safety boundaries', '## Tasks', '## Project facts', '## Project notes']);
  assert.ok(small.includes('asdk task list') && small.includes('asdk task start'), 'an agent is told to work in tasks, or nothing is recorded');
  assert.ok(small.includes(`project      my-app${LF}integration  main`) && !small.includes('gate G1'));
  for (const file of ['.asdk/gates.json', '.asdk/risk-paths.json', '.claude/settings.json']) assert.equal(existsSync(path.join(top, file)), false, file);

  // Someone writes their notes; the gate level then adds its sections above the facts and leaves the notes.
  const withNotes = small.replace(small.slice(small.indexOf('<!-- Replace with')), `- Start it with npm start.${LF}`);
  writeFileSync(path.join(top, 'AGENTS.md'), withNotes);
  commit();
  const up = init({ level: 'gate' });
  assert.deepEqual(does(up.plan), {
    '.asdk/project.json': 'keep',
    '.asdk/gates.json': 'write',
    '.asdk/risk-paths.json': 'write',
    '.asdk/rules.json': 'write',
    '.claude/settings.json': 'write',
    'AGENTS.md': 'add',
    'CLAUDE.md': 'keep',
  });
  const full = read('AGENTS.md');
  assert.deepEqual(full.split(LF).filter((line) => line.startsWith('## ')), ['## Safety boundaries', '## Tasks', '## Plan before editing', '## Verification by risk', '## Reporting', '## Project facts', '## Project notes']);
  assert.ok(full.endsWith(`## Project notes${LF}${LF}- Start it with npm start.${LF}`));
  const at = findFacts(full);
  assert.equal(full.slice(at.from, at.to), renderFacts(settingsOf(top)), 'the facts now have the gates');
  assert.ok(full.includes('gate G1'));
});

test('what cannot be told is not guessed: a project init cannot read gets no step of its own and is told so', (t) => {
  const { sb, top, init } = project(t, 'init-unknown', { node: false });
  const { plan } = init({ id: 'other' });
  assert.deepEqual([plan.found.kind, plan.found.manager, plan.found.scripts], ['unknown', null, {}]);
  const gates = loadGateConfig(top);
  assert.deepEqual(gates.gates.G1.steps.map((s) => s.name), ['rules from mistakes']);
  assert.deepEqual(gates.gates.G2.steps.map((s) => s.builtin), ['rules', 'references', 'deny-sync']);
  assert.deepEqual([gates.gates.G1.verifies, gates.gates.G2.verifies], ['lint', 'static'], 'no test is claimed that the gate does not run');
  assert.ok(plan.todo.some((line) => line.startsWith('This is not a kind of project init can read')));
  assert.deepEqual(loadRiskPaths(top).length, 1);

  // Its gate still decides a merge, and what is recorded for the task is what was run.
  git(sb, top, 'add', '-A');
  git(sb, top, 'commit', '-q', '-m', 'chore: asdk init');
  startTask(sb.env, { taskId: 'OTHER-001', cwd: top, type: 'docs', risk: 'low' });
  const wt = newWorktree(sb.env, { taskId: 'OTHER-001' });
  writeFileSync(path.join(wt.path, 'NOTES.md'), `# notes${LF}`);
  git(sb, wt.path, 'add', '-A');
  git(sb, wt.path, 'commit', '-q', '-m', 'docs: notes');
  const finished = finishWorktree(sb.env, { taskId: 'OTHER-001' });
  const task = loadTasks(sb.env).get('OTHER-001');
  assert.deepEqual([finished.merged, task.verifications.map((v) => `${v.check}:${v.result}:${v.gate}`), task.gate_runs.length], [true, ['lint:pass:G1'], 1]);
});

test('what init takes from a project, and the settings it makes of it', (t) => {
  const { sb, top } = project(t, 'init-detect', {
    scripts: { test: 'echo "Error: no test specified" && exit 1', 'type-check': 'tsc --noEmit', build: 'tsc', lint: '  ' },
    files: { 'pnpm-lock.yaml': '', '.github/workflows/ci.yml': 'on: push', '.gitlab-ci.yml': '' },
  });
  const found = detectProject(top, sb.env);
  assert.deepEqual([found.manager, found.lock_file, found.scripts, found.ci, found.branch, found.has_dev], ['pnpm', 'pnpm-lock.yaml', { typecheck: 'type-check', build: 'build' }, ['.github/workflows/**', '.gitlab-ci.yml'], 'main', false]);

  const gates = gatesFor(found);
  assert.deepEqual(gates.gates.G1.steps.map((s) => s.name), ['rules from mistakes'], 'the script npm writes into a new package.json is no test, and a built project is not given node --check');
  assert.deepEqual(gates.gates.G2.steps.filter((s) => s.run).map((s) => [s.name, s.kind, s.run]), [['type check', 'static', ['pnpm', 'run', 'type-check']], ['build', 'build', ['pnpm', 'run', 'build']]]);
  assert.deepEqual([gates.gates.G1.verifies, gates.gates.G2.verifies], ['lint', 'build']);
  assert.deepEqual(risksFor(found).rules.slice(1), [
    { paths: ['package.json', 'pnpm-lock.yaml'], risk: 'medium', reason: 'dependencies and scripts' },
    { paths: ['.github/workflows/**', '.gitlab-ci.yml'], risk: 'medium', reason: 'what the server runs' },
  ]);

  assert.deepEqual(['My App', 'demo_api.v2', '2048', '-x-', '專案'].map(idFromName), ['my-app', 'demo-api-v2', null, 'x', null]);
  writeFileSync(path.join(top, 'package.json'), '{ broken');
  assert.match(detectProject(top, sb.env).note, /^package\.json could not be read/);
});

test('init says no where it cannot be right, and --no-hooks or hooks of your own leave the clone alone', (t) => {
  const { sb, top, init, does } = project(t, 'init-refuse');
  const refused = (options, message) => assert.throws(() => planInit(sb.env, { cwd: top, ...options }), message);
  refused({ id: 'My App' }, /--id must be lowercase letters/);
  refused({ id: 'my-app', integration: 'no such branch' }, /--integration must be a branch name/);
  refused({ id: 'my-app', integration: 'release' }, /the branch "release" does not exist/);
  refused({ id: 'my-app', level: 'everything' }, /--level must be one of: record, gate/);
  assert.throws(() => planInit(sb.env, { cwd: sb.root }), /runs inside a git repository/);
  assert.throws(() => planInit(sb.env, { cwd: makeRepo(sb, sb.join('2048')) }), /no project id can be made of the folder name "2048"/);

  const wt = sb.join('linked');
  git(sb, top, 'worktree', 'add', '-q', '-b', 'side', wt);
  assert.throws(() => planInit(sb.env, { cwd: wt, id: 'my-app' }), /in the main checkout of a project, not in one of its worktrees/);
  refused({}, /no project id can be made of the folder name/);

  const quiet = init({ id: 'my-app', hooks: false });
  assert.deepEqual([quiet.plan.hooks, quiet.done.hooks], [{ does: 'skip', why: '--no-hooks' }, null]);
  assert.equal(does(quiet.plan)['.gitignore'], undefined);
  assert.equal(readProjectSettings(top).worktree_copy_files, undefined);
  assert.equal(existsSync(path.join(top, '.claude', 'settings.local.json')), false);
  refused({ id: 'another' }, /the project already says it is "my-app"/);
  refused({ integration: 'side' }, /the project already integrates on "main"/);

  installHooks(sb.env, { scope: 'user' });
  assert.match(planInit(sb.env, { cwd: top }).hooks.why, /in your own Claude Code settings/);
});

test('asdk init --dry-run shows what a run would do and writes nothing; a run then does it', (t) => {
  const { sb, top } = project(t, 'init-cli');
  const dry = runAsdk(sb, ['init', '--id', 'my-app', '--dry-run'], { cwd: top });
  assert.equal(dry.status, 0, dry.stderr);
  const lines = dry.stdout.split(/\r?\n/);
  assert.deepEqual(lines.slice(0, 3), ['nothing was written: this is what asdk init would do', 'project my-app, integrating on main (level: gate)', 'found: a Node project with npm; scripts: test']);
  assert.ok(lines.includes('would write') && lines.includes('hooks: would be installed in .claude/settings.local.json of this clone'));
  assert.equal(git(sb, top, 'status', '--porcelain').trim(), '');
  assert.deepEqual(loadConfig(sb.env).projects, []);

  const refused = runAsdk(sb, ['init'], { cwd: makeRepo(sb, sb.join('2048')) });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /give one with --id/);

  const run = runAsdk(sb, ['init', '--id', 'my-app', '--json'], { cwd: top });
  assert.equal(run.status, 0, run.stderr);
  const said = JSON.parse(run.stdout);
  assert.deepEqual([said.dry_run, said.id, said.integration, said.hooks.does], [false, 'my-app', 'main', 'install']);
  assert.equal(said.actions.some((a) => 'content' in a), false, 'what a file holds is in the file, not in the answer');
  assert.match(said.todo.at(-1), /^Look at the new files, then commit them on main/);
  mkdirSync(path.join(top, 'sub'));
  const second = runAsdk(sb, ['init'], { cwd: path.join(top, 'sub') });
  assert.ok(second.stdout.includes('already as init makes it') && !second.stdout.includes('for you to do'));
});

test('the READMEs show what asdk init --dry-run prints for a small Node project', (t) => {
  const sb = createSandbox(t, 'init-readme');
  const top = makeRepo(sb, sb.join('my-app'), {
    'package.json': `${JSON.stringify({ name: 'my-app', type: 'module', scripts: { test: 'node --test', lint: 'eslint .' } }, null, 2)}${LF}`,
    'src/index.mjs': `export const one = 1;${LF}`,
  });
  const printed = runAsdk(sb, ['init', '--dry-run'], { cwd: top });
  assert.equal(printed.status, 0, printed.stderr);
  const lines = printed.stdout.trimEnd().split(/\r?\n/);
  assert.equal(lines.join(LF).includes(sb.root), false, 'nothing of this machine is printed');
  for (const file of ['README.md', 'README.zh-TW.md']) {
    const text = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
    const shown = /<!-- init:start -->\n```text\n([\s\S]*?)\n```\n<!-- init:end -->/.exec(text);
    assert.ok(shown, `${file} has no init block`);
    assert.deepEqual(shown[1].split(LF), lines, `${file} does not show what "asdk init --dry-run" prints; copy its output into the block`);
  }
});

test('the agents level adds an implementer agent, and the flow of a task starts it: from an empty branch to the merge', (t) => {
  const { sb, top, read, init, does, commit } = project(t, 'init-agents');
  const { plan } = init({ id: 'my-app', level: 'agents' });
  assert.equal(plan.level, 'agents');
  assert.deepEqual([does(plan)['.claude/agents/implementer.md'], does(plan)['.claude/skills/verify/SKILL.md'], does(plan)['.asdk/gates.json'], does(plan)['.claude/settings.json']], ['write', 'skip', 'write', 'write']);
  assert.match(plan.actions.find((a) => a.file === '.claude/skills/verify/SKILL.md').effect, /the project has no \.asdk\/verify\.json/);
  assert.equal(existsSync(path.join(top, '.claude', 'skills')), false);

  // The agent: whole (its text replaces the default instructions of a session), with a report an agent can copy,
  // and without the step for a skill the project has not.
  const agent = read('.claude/agents/implementer.md');
  assert.ok(agent.startsWith(`---${LF}name: implementer${LF}`) && agent.includes(`model: sonnet${LF}effort: medium${LF}---`), 'no plan is known: the model of the template');
  assert.ok(plan.todo.some((line) => line.startsWith('No plan is known')) && plan.todo.some((line) => line.startsWith('Read .claude/agents/implementer.md once')));
  assert.ok(!agent.includes('asdk:verify') && !agent.includes('skills/verify') && agent.includes('Do not merge, push, review or end the'));
  const fence = String.fromCharCode(96).repeat(3);
  const example = JSON.parse(agent.slice(agent.indexOf(`${fence}json`) + 7, agent.indexOf(fence, agent.indexOf(`${fence}json`) + 7)));
  assert.deepEqual(validateContract('agent-report', example), { valid: true, errors: [] });
  assert.deepEqual(referencedPaths(agent).map((r) => r.path), ['AGENTS.md']);
  commit();
  assert.deepEqual(runDoctor(sb.env, { cwd: top }).checks.filter((c) => c.status === 'fail'), []);

  // A second run changes nothing, and the gate level leaves what the agents level added.
  const again = init({ level: 'agents' });
  assert.deepEqual([does(again.plan)['.claude/agents/implementer.md'], again.plan.actions.filter((a) => ['write', 'add'].includes(a.does))], ['keep', []]);
  assert.equal(does(init({ level: 'gate' }).plan)['.claude/agents/implementer.md'], undefined);
  assert.equal(read('.claude/agents/implementer.md'), agent);

  // A task: its brief recorded, an implementer started by the flow as the project's agent, the gate, the merge.
  startTask(sb.env, { taskId: 'APP-1', cwd: top, type: 'feature', risk: 'low', title: '加一個常數', profile: 'pro' });
  newWorktree(sb.env, { taskId: 'APP-1' });
  const brief = {
    schema_version: 1,
    task_id: 'APP-1',
    project_id: 'my-app',
    title: '加一個常數',
    goal: 'The module exports one more constant.',
    type: 'feature',
    risk: 'low',
    assignment: { role: 'implementer', model_tier: 'standard', isolation: 'fresh' },
    scope: { allowed_paths: ['*.mjs'], forbidden_paths: ['.asdk/**', '.claude/**'] },
    acceptance_criteria: [{ id: 'AC1', text: 'The module exports the constant.' }],
    base_branch: 'main',
  };
  recordBrief(sb.env, { taskId: 'APP-1', text: JSON.stringify(brief, null, 2) });
  const fake = fileURLToPath(new URL('../../test/fixtures/fake-implementer.mjs', import.meta.url));
  const said = sb.join('說了什麼.jsonl');
  const env = { ...sb.env, FAKE_IMPL_FILE: 'index.mjs', FAKE_IMPL_ARGS_FILE: said };
  const done = flowNext(env, { taskId: 'APP-1', implement: true, implementer: { command: process.execPath, args: [fake] } });
  assert.deepEqual([done.stop.kind, done.steps.map((s) => `${s.did} ${s.result}`)], ['merged', ['implement first: done, report PASS', 'finish merged']]);
  const { args } = JSON.parse(readFileSync(said, 'utf8').trim());
  assert.deepEqual([args[args.indexOf('--agent') + 1], args[args.indexOf('--model') + 1]], ['implementer', 'sonnet']);
});

test('the agents level with a plan and a way to start the application: the model of the plan, and the verify skill', (t) => {
  const { sb, read, init, does } = project(t, 'init-agents-verify', {
    files: { '.asdk/verify.json': `${JSON.stringify({ schema_version: 1, launch: { run: ['node', 'index.mjs'], env: { PORT: '{port}' }, ready: { path: '/', status: 200 } }, scenarios_dir: 'test/scenarios' }, null, 2)}${LF}`, 'test/scenarios/.gitkeep': '' },
  });
  changePlan(sb.env, { plan: 'max-5x' });
  const { plan } = init({ id: 'my-app', level: 'agents' });
  assert.deepEqual([does(plan)['.claude/agents/implementer.md'], does(plan)['.claude/skills/verify/SKILL.md']], ['write', 'write']);
  const agent = read('.claude/agents/implementer.md');
  assert.ok(agent.includes(`model: opus${LF}effort: high${LF}---`), agent.slice(0, 300));
  assert.ok(agent.includes('as `.claude/skills/verify/SKILL.md`') && !agent.includes('asdk:verify'));
  assert.equal(read('.claude/skills/verify/SKILL.md'), readFileSync(new URL('../templates/skills/verify/SKILL.md', import.meta.url), 'utf8'));
  assert.ok(!plan.todo.some((line) => line.startsWith('No plan is known')));

  // A project's own agent is kept, every byte.
  const own = project(t, 'init-agents-own', { files: { '.claude/agents/implementer.md': `---${CRLF}name: implementer${CRLF}---${CRLF}ours${CRLF}` } });
  assert.equal(own.does(own.init({ id: 'my-app', level: 'agents' }).plan)['.claude/agents/implementer.md'], 'keep');
  assert.equal(own.read('.claude/agents/implementer.md'), `---${CRLF}name: implementer${CRLF}---${CRLF}ours${CRLF}`);

  // The template without its marks is a fault of the kit, not of a project.
  assert.throws(() => implementerAgent({ verify: true, text: 'no marks' }), /no marked step/);
});
