// asdk doctor: does a project still agree with itself?

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSandbox, git, makeDemoRepo, makeRepo, runAsdk } from '../../test/helpers/sandbox.mjs';
import { startTask } from '../../collector/lib/tasks.mjs';
import { finishWorktree, newWorktree } from '../../orchestration/lib/worktree.mjs';
import { runDoctor } from '../init/doctor.mjs';
import { applyInit, planInit } from '../init/init.mjs';

const LF = String.fromCharCode(10);
const CRLF = String.fromCharCode(13, 10);
const TEST = ["import { test } from 'node:test';", "import assert from 'node:assert/strict';", "test('one', () => assert.equal(1, 1));", ''].join(LF);

/** A Node project that init has made ready and whose files are committed. */
function ready(t, label, { files = {}, init = {} } = {}) {
  const sb = createSandbox(t, label);
  const top = makeRepo(sb, sb.join('我的 專案'), { 'package.json': `${JSON.stringify({ name: 'my-app', type: 'module', scripts: { test: 'node --test' } }, null, 2)}${LF}`, 'index.test.mjs': TEST, ...files });
  applyInit(sb.env, planInit(sb.env, { cwd: top, id: 'my-app', ...init }));
  const commit = (message = 'chore: change') => {
    git(sb, top, 'add', '-A');
    git(sb, top, 'commit', '-q', '-m', message);
  };
  commit('chore: asdk init');
  const read = (file) => readFileSync(path.join(top, file), 'utf8');
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(top, file)), { recursive: true });
    writeFileSync(path.join(top, file), text);
  };
  const change = (file, edit) => write(file, `${JSON.stringify(edit(JSON.parse(read(file))), null, 2)}${LF}`);
  const doctor = (options = {}) => Object.fromEntries(runDoctor(sb.env, { cwd: top, ...options }).checks.map((c) => [c.name, c]));
  const status = (options) => Object.fromEntries(Object.entries(doctor(options)).map(([name, c]) => [name, c.status]));
  return { sb, top, commit, read, write, change, doctor, status };
}

const ALL_OK = {
  project: 'ok',
  'integration branch': 'ok',
  gates: 'ok',
  'risk paths': 'ok',
  'agent rules': 'ok',
  'claude code': 'ok',
  'deny rules': 'ok',
  'paths in agent instructions': 'ok',
  implementer: 'ok',
  hooks: 'ok',
  'tasks and worktrees': 'ok',
};

test('a project init has just made ready agrees with itself, from any folder of it', (t) => {
  const { sb, top, status } = ready(t, 'doctor-ok');
  assert.deepEqual(status(), ALL_OK);
  mkdirSync(path.join(top, 'src'));
  const cli = runAsdk(sb, ['doctor'], { cwd: path.join(top, 'src') });
  assert.equal(cli.status, 0, cli.stderr);
  const lines = cli.stdout.trim().split(/\r?\n/);
  assert.equal(lines.length, 11);
  assert.equal(lines[0], 'ok   project: my-app, registered for this folder');
  assert.ok(lines.every((line) => line.startsWith('ok   ')));
  assert.deepEqual(JSON.parse(runAsdk(sb, ['doctor', '--json'], { cwd: top }).stdout).map((c) => c.status), Array(11).fill('ok'));
});

test('a project that does not say who it is fails at once, and so does a folder that is no repository', (t) => {
  const sb = createSandbox(t, 'doctor-none');
  const bare = makeRepo(sb, sb.join('bare'));
  assert.deepEqual(runDoctor(sb.env, { cwd: bare }).checks.map((c) => [c.name, c.status]), [['project', 'fail']]);
  const cli = runAsdk(sb, ['doctor'], { cwd: bare });
  assert.equal(cli.status, 1);
  assert.match(cli.stdout, /^fail project: no \.asdk\/project\.json: the project does not say who it is; run "asdk init"/);
  assert.match(runDoctor(sb.env, { cwd: sb.root }).checks[0].detail, /not inside a git repository/);

  mkdirSync(path.join(bare, '.asdk'));
  writeFileSync(path.join(bare, '.asdk', 'project.json'), '{ "schema_version": 1, "id": "Bad Id" }');
  assert.match(runDoctor(sb.env, { cwd: bare }).checks[0].detail, /id must be lowercase letters/);
});

test('settings that changed without the rules: the facts fail, and --fix writes them again and nothing else', (t) => {
  const { read, change, doctor, status } = ready(t, 'doctor-facts');
  const before = read('AGENTS.md');
  change('.asdk/gates.json', (gates) => {
    gates.gates.G1.steps.at(-1).name = 'unit tests';
    gates.merge_policy.medium.reviews = { human: 1 };
    return gates;
  });
  const found = doctor();
  assert.equal(found['agent rules'].status, 'fail');
  assert.match(found['agent rules'].detail, /are not what the settings say; "asdk doctor --fix" writes them again/);
  assert.equal(read('AGENTS.md'), before, 'looking changes nothing');

  const fixed = doctor({ fix: true });
  assert.deepEqual([fixed['agent rules'].status, fixed['agent rules'].fixed], ['ok', true]);
  const after = read('AGENTS.md');
  assert.ok(after.includes('gate G1         syntax check, rules from mistakes, unit tests') && after.includes('merge medium    gate G2, 1 review by a person'));
  const outside = (text) => [text.slice(0, text.indexOf('<!-- asdk:facts:start -->')), text.slice(text.indexOf('<!-- asdk:facts:end -->'))];
  assert.deepEqual(outside(after), outside(before));
  assert.deepEqual(status(), ALL_OK);
});

test('a file with the line ends of Windows keeps them, and its facts are still read as right', (t) => {
  const { read, change, doctor, status } = ready(t, 'doctor-crlf', { files: { 'AGENTS.md': ['# Ours', '', 'Be kind.', ''].join(CRLF) } });
  assert.equal(status()['agent rules'], 'ok');
  change('.asdk/risk-paths.json', (risks) => ({ ...risks, rules: [...risks.rules, { paths: ['index.test.mjs'], risk: 'medium', reason: 'the only test' }] }));
  assert.equal(status()['agent rules'], 'fail');
  doctor({ fix: true });
  const text = read('AGENTS.md');
  assert.ok(text.includes(`risk medium     index.test.mjs (the only test)${CRLF}`));
  assert.equal(text.split(CRLF).join('').includes(LF), false);
});

test('a gate step that cannot run fails; a command that is not on this machine is a warning', (t) => {
  const { change, doctor } = ready(t, 'doctor-gates');
  const withStep = (run) => change('.asdk/gates.json', (gates) => {
    gates.gates.G1.steps = [...gates.gates.G1.steps.filter((step) => step.builtin === 'rules'), { name: 'checks', kind: 'unit', run }];
    return gates;
  });
  const gates = () => doctor().gates;

  withStep(['npm', 'run', 'no-such-script']);
  assert.deepEqual([gates().status, gates().detail], ['fail', 'a step cannot run: checks: package.json has no script "no-such-script" (G1)']);
  withStep(['node', '--test', 'test/unit/**/*.test.mjs']);
  assert.match(gates().detail, /checks: no file matches test\/unit\/\*\*\/\*\.test\.mjs \(G1\)/);
  withStep(['node', 'scripts/check.mjs']);
  assert.match(gates().detail, /checks: scripts\/check\.mjs does not exist/);
  withStep(['node', '--test', '*.test.mjs']);
  assert.equal(gates().status, 'ok');
  withStep(['asdk-no-such-tool-xyz', '--all']);
  assert.deepEqual([gates().status, gates().detail], ['warn', 'a step names a command that is not here: checks: "asdk-no-such-tool-xyz" is not found on this machine (G1)']);

  change('.asdk/gates.json', (g) => ({ ...g, gates: { ...g.gates, G1: { steps: [] } } }));
  assert.match(gates().detail, /gate G1: "steps" must be a non-empty array/);
});

test('the branch that integrates has to be there, and to be named in one place', (t) => {
  const { change, doctor } = ready(t, 'doctor-branch');
  change('.asdk/gates.json', (gates) => ({ ...gates, integration_branch: 'dev' }));
  assert.match(doctor()['integration branch'].detail, /\.asdk\/project\.json says "main" and \.asdk\/gates\.json says "dev"; take it out of \.asdk\/gates\.json/);
  change('.asdk/gates.json', (gates) => ({ ...gates, integration_branch: 'main' }));
  assert.equal(doctor()['integration branch'].status, 'ok', 'the same branch twice is no fault');
  change('.asdk/project.json', (own) => ({ ...own, integration_branch: 'release' }));
  assert.deepEqual([doctor()['integration branch'].status, doctor()['integration branch'].detail], ['fail', 'the branch "release" does not exist']);
});

test('rules that protect nothing, rules Claude Code does not read, and deny rules that went missing', (t) => {
  const { sb, top, read, write, change, commit, doctor } = ready(t, 'doctor-rules');

  change('.asdk/risk-paths.json', (risks) => ({ ...risks, rules: [...risks.rules, { paths: ['migrations/**'], risk: 'high' }] }));
  assert.deepEqual([doctor()['risk paths'].status, doctor()['risk paths'].detail], ['warn', '1 of 3 rule(s) match no file: migrations/**']);

  write('CLAUDE.md', `Be brief.${LF}`);
  assert.match(doctor()['claude code'].detail, /CLAUDE\.md does not import AGENTS\.md/);
  rmSync(path.join(top, 'CLAUDE.md'));
  assert.deepEqual([doctor()['claude code'].status, doctor()['claude code'].detail], ['ok', 'no CLAUDE.md, so Claude Code reads AGENTS.md itself']);

  // Two deny rules are taken out by hand; --fix puts them back after the ones that are there.
  const settings = JSON.parse(read('.claude/settings.json'));
  const kept = settings.permissions.deny.slice(2);
  write('.claude/settings.json', `{ "permissions": { "deny": ${JSON.stringify(kept)} }, "model": "sonnet" }`);
  assert.match(doctor()['deny rules'].detail, /lacks 2 of the kit's deny rule\(s\): Bash\(git push \*\), Bash\(git reset --hard \*\)/);
  assert.deepEqual([doctor({ fix: true })['deny rules'].status, doctor()['deny rules'].status], ['ok', 'ok']);
  const mended = JSON.parse(read('.claude/settings.json'));
  assert.deepEqual([mended.permissions.deny, mended.model], [[...kept, ...settings.permissions.deny.slice(0, 2)], 'sonnet']);
  assert.ok(read('.claude/settings.json').endsWith(', "model": "sonnet" }'));

  // A folder of the project with settings of its own that do not repeat the root's.
  write('web/.claude/settings.json', '{ "permissions": { "deny": [] } }');
  commit();
  assert.match(doctor()['deny rules'].detail, /web\/\.claude\/settings\.json lacks \d+ root deny rule\(s\)/);
  assert.equal(doctor()['deny rules'].status, 'warn');

  // A path the rules name and that is not there.
  write('AGENTS.md', `${read('AGENTS.md')}- The schema is in ${String.fromCharCode(96)}docs/schema.md${String.fromCharCode(96)}.${LF}`);
  commit();
  const paths = doctor()['paths in agent instructions'];
  assert.equal(paths.status, 'fail');
  assert.match(paths.detail, /docs\/schema\.md does not exist/);
  assert.equal(runAsdk(sb, ['doctor'], { cwd: top }).status, 1);
});

test('nothing records the clone; a task open for long, one merged and not ended, and what a merge left', (t) => {
  const { sb, top, doctor } = ready(t, 'doctor-left', { init: { hooks: false } });
  assert.deepEqual([doctor().hooks.status, doctor()['tasks and worktrees'].status], ['warn', 'ok']);

  const now = new Date('2030-03-10T09:00:00Z');
  const daysAgo = (n) => new Date(now.getTime() - n * 24 * 60 * 60 * 1000);
  startTask(sb.env, { taskId: 'APP-001', cwd: top, type: 'feature', risk: 'low', now: daysAgo(8) });
  startTask(sb.env, { taskId: 'APP-002', cwd: top, type: 'feature', risk: 'low', now: daysAgo(6) });
  startTask(sb.env, { taskId: 'APP-003', cwd: top, type: 'docs', risk: 'low', now: daysAgo(1) });
  const wt = newWorktree(sb.env, { taskId: 'APP-003', now: daysAgo(1) });
  writeFileSync(path.join(wt.path, 'NOTES.md'), `# notes${LF}`);
  git(sb, wt.path, 'add', '-A');
  git(sb, wt.path, 'commit', '-q', '-m', 'docs: notes');
  // The worktree stays (git cannot remove it), and somebody writes into it after the merge.
  assert.equal(finishWorktree(sb.env, { taskId: 'APP-003', remove: () => ({ ok: false }), now: daysAgo(1) }).cleanup.state, 'waiting');
  writeFileSync(path.join(wt.path, 'more.md'), 'later');
  const left = () => doctor({ now })['tasks and worktrees'];
  assert.deepEqual([left().status, left().detail], [
    'warn',
    'APP-001 has been open for 8 days; APP-003 is merged and has not ended; the worktree of APP-003 is merged and was left: it has changes that are not committed',
  ]);
  // Once the folder is as the merge left it, looking is enough to have it removed.
  rmSync(path.join(wt.path, 'more.md'));
  assert.equal(left().detail, 'APP-001 has been open for 8 days; APP-003 is merged and has not ended');
});

test('an id that another folder has on this machine is a fault to settle, not to guess', (t) => {
  const { sb, top, doctor } = ready(t, 'doctor-conflict');
  const copy = sb.join('第二 份');
  git(sb, sb.root, 'clone', '-q', top, copy);
  const found = runDoctor(sb.env, { cwd: copy }).checks[0];
  assert.equal(found.status, 'fail');
  assert.ok(found.detail.startsWith('the id "my-app" is registered on this machine for another folder (') && found.detail.includes('asdk project remove my-app'));
  assert.equal(doctor().project.status, 'ok');
});

test('the demo project agrees with itself', (t) => {
  const sb = createSandbox(t, 'doctor-demo');
  const demo = makeDemoRepo(sb, sb.join('示範 專案'));
  const checks = runDoctor(sb.env, { cwd: demo }).checks;
  assert.deepEqual(checks.filter((c) => c.status === 'fail'), []);
  assert.deepEqual(checks.filter((c) => c.status === 'warn').map((c) => c.name), ['hooks'], 'a copy made for a test has no hooks');
});

test('the implementer the flow starts: none, the one init wrote, one that names itself otherwise, and an example nobody can copy', (t) => {
  const { read, write, doctor } = ready(t, 'doctor-implementer', { init: { level: 'agents' } });
  const file = '.claude/agents/implementer.md';
  const wrote = read(file);
  assert.deepEqual([doctor().implementer.status, doctor().implementer.detail], ['ok', `${file}, with an example report in the format the kit checks`]);
  assert.equal(doctor()['paths in agent instructions'].status, 'ok', 'the agent names no file the project has not');

  write(file, wrote.replace('name: implementer', 'name: builder'));
  assert.deepEqual([doctor().implementer.status, doctor().implementer.detail.includes('names itself "builder"')], ['fail', true]);
  // The project says which agent the flow starts.
  write('.asdk/implement.json', JSON.stringify({ schema_version: 1, agent: 'builder' }));
  assert.match(doctor().implementer.detail, /^no \.claude\/agents\/builder\.md: /);
  write('.claude/agents/builder.md', wrote.replace('name: implementer', 'name: builder'));
  assert.equal(doctor().implementer.status, 'ok');
  write('.asdk/implement.json', '{ "schema_version": 1, "retries": 9 }');
  assert.deepEqual([doctor().implementer.status, doctor().implementer.detail.includes('unknown setting "retries"')], ['fail', true]);
  write('.asdk/implement.json', JSON.stringify({ schema_version: 1 }));

  // An example that is not what the kit checks: whoever copies it is sent back.
  write(file, wrote.replace('"status": "completed"', '"status": "done"'));
  assert.deepEqual([doctor().implementer.status, doctor().implementer.detail.includes('is not a valid agent report')], ['warn', true]);
  write(file, wrote.replace('"schema_version": 1,', '"schema_version": 1'));
  assert.match(doctor().implementer.detail, /is not JSON/);
  write(file, wrote.slice(0, wrote.indexOf('- Reply with your report')));
  assert.match(doctor().implementer.detail, /shows no example of an agent report/);
});
