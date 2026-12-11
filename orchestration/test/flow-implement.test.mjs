// R5: `asdk flow next --implement` starts an implementer where a task goes back, and says when it does not.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSandbox, git, runAsdk } from '../../test/helpers/sandbox.mjs';
import { setupDemo } from '../../tools/lib/demo.mjs';
import { IMPLEMENT_DENIED, implementerArgs, implementerEnv, readImplementerStream } from '../../adapters/claude-code/implementer.mjs';
import { recordSnapshot } from '../../collector/lib/quota.mjs';
import { loadConfig, saveConfig } from '../../collector/lib/registry.mjs';
import { loadTasks, startTask } from '../../collector/lib/tasks.mjs';
import { recordBrief } from '../../governance/gate/brief.mjs';
import { flowStatus } from '../lib/flow.mjs';
import { flowNext } from '../lib/flow-next.mjs';
import { reviewByPerson } from '../lib/flow-person.mjs';
import { IMPLEMENT_DEFAULTS, loadImplementConfig } from '../lib/implement-config.mjs';
import { newWorktree } from '../lib/worktree.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'fixtures');
const FAKE_REVIEWER = path.join(FIXTURES, 'fake-reviewer.mjs');
const FAKE = path.join(FIXTURES, 'fake-implementer.mjs');
const claude = { command: process.execPath, args: [FAKE_REVIEWER] };
const implementer = { command: process.execPath, args: [FAKE] };
const LF = String.fromCharCode(10);

/** A demo project in a folder with a Chinese name and a space, with one task started and its worktree made. */
function setup(t, label, { taskId = 'DEMO-001', risk = 'low', script = 'good', file } = {}) {
  const sb = createSandbox(t, label);
  const repo = sb.join('專案 demo-api');
  const said = sb.join('說了什麼 args.jsonl');
  const env = { ...sb.env, FAKE_REVIEW_MODE: 'accept', FAKE_IMPL_SCRIPT: script, FAKE_IMPL_STATE: sb.join('第幾次 run.txt'), FAKE_IMPL_ARGS_FILE: said, ...(file ? { FAKE_IMPL_FILE: file } : {}) };
  setupDemo(env, { target: repo });
  const config = loadConfig(env);
  config.worktrees = { root: sb.join('工作 樹') };
  saveConfig(env, config);
  startTask(env, { taskId, cwd: repo, type: 'feature', risk, title: 'Add due dates', estimateHours: 6, profile: 'max' });
  const wt = newWorktree(env, { taskId }).path;
  const told = () => (existsSync(said) ? readFileSync(said, 'utf8').trim().split(LF).map((line) => JSON.parse(line)) : []);
  return { sb, env, repo, wt, taskId, told };
}

const did = (result) => result.steps.map((s) => `${s.did} ${s.result}`);
const stopOf = (result) => [result.stop.kind, result.stop.reason, result.stop.stage];
const next = (env, more = {}) => flowNext(env, { taskId: 'DEMO-001', claude, implementer, implement: true, ...more });
const runsOf = (env, taskId = 'DEMO-001') => loadTasks(env).get(taskId).implement_runs;

test('from an empty branch to the merge with nobody in between; without the option nothing is started', (t) => {
  // The HTTP layer is medium risk: a checked report and a review by an agent are asked for.
  const { sb, env, wt, told } = setup(t, 'impl-whole', { file: 'src/server.mjs' });

  const plain = flowNext(env, { taskId: 'DEMO-001', claude, implementer });
  assert.deepEqual([stopOf(plain), did(plain), told().length], [['implementer', 'no_commits', 'implementation'], [], 0]);

  const done = next(env);
  assert.deepEqual([stopOf(done), did(done)], [['merged', 'accept_and_end', 'acceptance'], ['implement first: done, report PASS', 'finish reviews', 'review accept', 'finish merged']]);

  // What it was told: the task, the brief of the branch and its hash, and what is not its to do.
  const [first] = told();
  assert.equal(told().length, 1);
  assert.equal(first.cwd, wt);
  assert.ok(first.prompt.startsWith('Implement task DEMO-001 in this worktree: branch ') && first.prompt.includes('to be merged into dev.'));
  assert.ok(first.prompt.includes('The brief is briefs/DEMO-001.json.') && !first.prompt.includes('--- brief ---') && !first.prompt.includes('came back'));
  assert.ok(first.prompt.includes('Do not merge, push, review or end the task'));

  // How it was started: as the project's implementer agent, with the model and effort of the profile,
  // the person's own settings and MCP servers left out, and the commands of a person refused whatever the project says.
  const arg = (name) => first.args[first.args.indexOf(name) + 1];
  assert.deepEqual([arg('--agent'), arg('--model'), arg('--effort'), arg('--setting-sources'), arg('--permission-mode'), arg('--output-format')], ['implementer', 'opus', 'high', 'project,local', 'acceptEdits', 'stream-json']);
  assert.ok(first.args.includes('--strict-mcp-config'));
  assert.deepEqual(arg('--allowedTools').split(','), IMPLEMENT_DEFAULTS.allowed_tools);
  const refused = arg('--disallowedTools').split(',');
  for (const rule of ['Bash(asdk flow approve *)', 'Bash(asdk flow refuse *)', 'Bash(asdk flow accept *)', 'Bash(asdk task verify * --executor human*)', 'Bash(asdk task end *)', 'Bash(asdk wt finish *)', 'Bash(git push *)']) assert.ok(refused.includes(rule), rule);

  // On record: one run, why, how it ended, the commits before and after, and where what it printed is kept.
  const [run] = runsOf(env);
  assert.deepEqual([run.attempt, run.reason, run.status, run.model, run.effort, run.agent, run.report, run.denials, run.turns], [1, 'first', 'done', 'opus', 'high', 'implementer', 'PASS', 0, 12]);
  assert.ok(run.head_before !== run.head_after && /^[0-9a-f]{40}$/.test(run.head_after));
  const kept = path.join(sb.env.AGENTIC_METRICS_HOME ?? '', ...run.dir.split('/'));
  assert.ok(run.dir.startsWith('implement/demo-api/DEMO-001/1-'));
  if (sb.env.AGENTIC_METRICS_HOME) for (const name of ['prompt.txt', 'stream.jsonl', 'reply.txt']) assert.ok(existsSync(path.join(kept, name)), name);
});

test('through the command: the exit code, what was done, and a second call that starts nothing', (t) => {
  const { sb, env, told } = setup(t, 'impl-cli');
  const shown = runAsdk(sb, ['flow', 'next', 'DEMO-001', '--implement'], { env: { ...env, AGENTIC_IMPLEMENTER: FAKE } });
  assert.equal(shown.status, 0, shown.stderr + shown.stdout);
  assert.ok(shown.stdout.includes('started an implementer: first: done, report PASS') && shown.stdout.includes('ran wt finish: merged'), shown.stdout);
  const again = runAsdk(sb, ['flow', 'next', 'DEMO-001', '--implement', '--json'], { env: { ...env, AGENTIC_IMPLEMENTER: FAKE } });
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual([JSON.parse(again.stdout).steps, told().length], [[], 1]);
});

test('a gate that fails twice: the implementer is told what the step printed, mends it, and the change is merged', (t) => {
  const { env, told } = setup(t, 'impl-gate', { script: 'broken,good' });
  const done = next(env);
  assert.deepEqual([stopOf(done), did(done)], [['merged', 'accept_and_end', 'acceptance'], ['implement first: done, report PASS', 'finish gate', 'finish gate', 'implement gate: done, report PASS', 'finish merged']]);
  const [, second] = told();
  assert.ok(second.prompt.includes('This is not the first time: the change came back.'));
  assert.ok(second.prompt.includes('did not pass on commit') && second.prompt.includes('Its steps: syntax check: fail'), second.prompt);
  assert.ok(second.prompt.includes('step "syntax check" fail') && second.prompt.includes('todos.mjs'), 'the end of what the failed step printed');
  assert.deepEqual(runsOf(env).map((r) => [r.attempt, r.reason, r.status]), [[1, 'first', 'done'], [2, 'gate', 'done']]);
  assert.equal(loadTasks(env).get('DEMO-001').sent_back.length, 1);
});

test('a gate that fails again after the change went back: a person decides, and no third implementer is started', (t) => {
  const { sb, env, told } = setup(t, 'impl-gate-twice', { script: 'broken' });
  const stopped = next(env);
  assert.deepEqual([stopOf(stopped), stopped.stop.would_send_back, did(stopped).filter((s) => s.startsWith('implement'))], [['person', 'sent_back_before', 'gate'], 'gate', ['implement first: done, report PASS', 'implement gate: done, report PASS']]);
  const shown = runAsdk(sb, ['flow', 'next', 'DEMO-001', '--implement'], { env: { ...env, AGENTIC_IMPLEMENTER: FAKE } });
  assert.equal(shown.status, 3, shown.stderr);
  assert.equal(told().length, 2);
});

test('a finding a reviewer proved goes to the implementer with the test that shows it', (t) => {
  const { env, told } = setup(t, 'impl-finding', { file: 'src/server.mjs' });
  // The reviewer proves a finding on the first version and passes the second.
  const first = next({ ...env, FAKE_REVIEW_MODE: 'prove' }, { implement: false });
  assert.deepEqual(stopOf(first), ['implementer', 'no_commits', 'implementation']);
  const back = flowNext({ ...env, FAKE_REVIEW_MODE: 'prove', FAKE_IMPL_SCRIPT: 'good,hang' }, { taskId: 'DEMO-001', claude, implementer, implement: true, implementTimeoutMs: 1500 });
  assert.deepEqual([stopOf(back), did(back)], [['person', 'implementer_timeout', 'agent_review'], ['implement first: done, report PASS', 'finish reviews', 'review concerns', 'implement finding: timeout']]);
  const [, second] = told();
  assert.ok(second.prompt.includes('the kit proved this finding by running the test the reviewer gave'));
  assert.ok(second.prompt.includes('- F1: The list is wrong (src/todos.mjs, line 20)') && second.prompt.includes("assert.equal(createStore().list().length, 99)"), second.prompt);
  assert.ok(!second.prompt.includes('F2') && !second.prompt.includes('F3'), 'what was not proven is not sent back');
  assert.deepEqual(runsOf(env).map((r) => [r.reason, r.status]), [['first', 'done'], ['finding', 'timeout']]);
});

test('a person refuses a change with a reason: the implementer is told the reason, and the new change waits for the person again', (t) => {
  const { sb, env, repo, told } = setup(t, 'impl-person', { taskId: 'DEMO-001', risk: 'high' });
  const waits = next(env);
  assert.deepEqual([stopOf(waits), did(waits)], [['person', 'review_owed', 'person_review'], ['implement first: done, report PASS', 'finish reviews', 'review accept']]);
  const refused = reviewByPerson(env, { taskId: 'DEMO-001', change: waits.flow.change_id, result: 'fail', reason: '日期要用 UTC 比較, not local time' });
  assert.equal(refused.recorded, true);

  const again = next(env);
  assert.deepEqual([stopOf(again), did(again)], [['person', 'review_owed', 'person_review'], ['implement person: done, report PASS', 'finish reviews', 'review accept']]);
  const [, second] = told();
  assert.ok(second.prompt.includes('A person reviewed commit') && second.prompt.includes('What the person said: 日期要用 UTC 比較, not local time'), second.prompt);
  assert.notEqual(again.flow.change_id, waits.flow.change_id);

  // The person passes the new change, and it is merged.
  const shown = runAsdk(sb, ['flow', 'approve', 'DEMO-001', '--change', again.flow.change_id.slice(0, 12), '--claude', FAKE_REVIEWER], { env, cwd: repo });
  assert.equal(shown.status, 0, shown.stderr + shown.stdout);
});

test('what stops for a person instead of starting an implementer, or after one', async (t) => {
  await t.test('no commit after a run: it is not started again for the same thing', () => {
    const { sb, env, told } = setup(t, 'impl-nothing', { script: 'no-commit' });
    const stopped = next(env);
    assert.deepEqual([stopOf(stopped), stopped.stop.implementer.committed, did(stopped), stopped.stop.handed_back], [['person', 'implementer_no_report', 'implementation'], false, ['implement first: done, no report'], 'no_commits']);
    // Asked again, with nothing changed: no second implementer for the same thing.
    const shown = runAsdk(sb, ['flow', 'next', 'DEMO-001', '--implement'], { env: { ...env, AGENTIC_IMPLEMENTER: FAKE } });
    assert.equal(shown.status, 3, shown.stderr);
    assert.ok(!shown.stdout.includes('started an implementer'));
    assert.ok(shown.stdout.includes('waits for a person at implementation: the implementer ended and the branch has no commit: it is not started again for this by itself'), shown.stdout);
    assert.equal(told().length, 1);
  });

  await t.test('a commit and no report: a person, and no second run to ask for it', () => {
    const { env, told } = setup(t, 'impl-noreport', { script: 'no-report', file: 'src/server.mjs' });
    const stopped = next(env);
    assert.deepEqual([stopOf(stopped), stopped.stop.implementer.committed, did(stopped)], [['person', 'implementer_no_report', 'implementation'], true, ['implement first: done, no report']]);
    assert.equal(told().length, 1);
    assert.deepEqual(runsOf(env).map((r) => [r.reason, r.report]), [['first', 'none']]);
  });

  await t.test('a report that disagrees with the commit goes back once; mended, the flow goes on', () => {
    const { env, told } = setup(t, 'impl-report', { script: 'wrong-report,report-only', file: 'src/server.mjs' });
    const done = next(env);
    assert.deepEqual([stopOf(done), did(done)], [['merged', 'accept_and_end', 'acceptance'], ['implement first: done, report ISSUES', 'implement report: done, report PASS', 'finish reviews', 'review accept', 'finish merged']]);
    assert.ok(told()[1].prompt.includes('The report you gave disagrees with commit') && told()[1].prompt.includes('Reply with a report that is true of the commit.'), told()[1].prompt);
  });

  await t.test('a report that still disagrees: a person', () => {
    const { env, told } = setup(t, 'impl-report-twice', { script: 'wrong-report', file: 'src/server.mjs' });
    const stopped = next(env);
    assert.deepEqual([stopOf(stopped), stopped.stop.implementer.why, runsOf(env).map((r) => r.reason)], [['person', 'implementer_no_progress', 'report'], 'report', ['first', 'report']]);
    assert.equal(told().length, 2);
  });

  await t.test('an action it was refused, and the task not ready: it waits for a person and is not a failure', () => {
    const { sb, env } = setup(t, 'impl-denied', { script: 'denied' });
    const stopped = next(env);
    assert.deepEqual([stopOf(stopped), stopped.stop.implementer.denied, did(stopped)], [['person', 'permission_needed', 'implementation'], ['Bash: npm install left-pad'], ['implement first: done, no report']]);
    assert.ok(existsSync(path.join(stopped.stop.implementer.dir, 'stream.jsonl')));
    assert.deepEqual(runsOf(env).map((r) => [r.status, r.denials]), [['done', 1]]);
    const shown = runAsdk(sb, ['flow', 'next', 'DEMO-001', '--implement'], { env: { ...env, AGENTIC_IMPLEMENTER: FAKE, FAKE_IMPL_STATE: sb.join('again.txt') } });
    assert.equal(shown.status, 3, shown.stderr);
  });

  await t.test('refused an action and done all the same: the flow goes on', () => {
    const { env } = setup(t, 'impl-denied-done', { script: 'denied-done' });
    assert.deepEqual(stopOf(next(env)), ['merged', 'accept_and_end', 'acceptance']);
  });

  await t.test('a session that ends in an error, and one that loaded an MCP server', () => {
    const failed = setup(t, 'impl-error', { script: 'error' });
    const stopped = next(failed.env);
    assert.deepEqual([stopOf(stopped), stopped.stop.implementer.problem], [['person', 'implementer_failed', 'implementation'], 'the session ended with an error (error_during_execution)']);
    assert.deepEqual(runsOf(failed.env).map((r) => r.status), ['failed']);
    const loaded = setup(t, 'impl-mcp', { script: 'mcp' });
    const said = next(loaded.env);
    assert.deepEqual([said.stop.reason, said.stop.implementer.problem], ['implementer_failed', '1 MCP server(s) were loaded: the session is not the one the kit asked for']);
  });

  await t.test('the limit of implementers for one task', () => {
    const { sb, env, repo, wt, told } = setup(t, 'impl-limit', { script: 'no-commit,good' });
    mkdirSync(path.join(repo, '.asdk'), { recursive: true });
    writeFileSync(path.join(repo, '.asdk', 'implement.json'), JSON.stringify({ schema_version: 1, max_runs_per_task: 1 }));
    git(sb, repo, 'add', '-A');
    git(sb, repo, 'commit', '-q', '-m', 'chore: one implementer per task');
    assert.equal(next(env).stop.reason, 'implementer_no_report');
    // A person commits something by hand; the report of it is owed, and the one run the project allows is used up.
    writeFileSync(path.join(wt, 'src', 'server.mjs'), readFileSync(path.join(wt, 'src', 'server.mjs'), 'utf8') + '// by hand' + LF);
    git(sb, wt, 'add', '-A');
    git(sb, wt, 'commit', '-q', '-m', 'feat: by hand');
    const stopped = next(env);
    assert.deepEqual([stopOf(stopped), stopped.stop.implementer.limit, stopped.stop.implementer.runs, did(stopped)], [['person', 'implement_limit', 'report'], 1, 1, []]);
    assert.equal(told().length, 1);
  });

  await t.test('the quota nearly used up: nothing is started; a window that has reset says nothing', () => {
    const { env, told } = setup(t, 'impl-quota');
    const now = new Date('2026-12-01T10:00:00Z');
    recordSnapshot(env, { windows: [{ name: 'five_hour', used_pct: 85, resets_at: '2026-12-01T12:00:00Z' }], now: new Date('2026-12-01T09:00:00Z') });
    const stopped = next(env, { now });
    assert.deepEqual([stopOf(stopped), stopped.stop.implementer.window, stopped.stop.implementer.used_pct, did(stopped), told().length], [['person', 'quota', 'implementation'], 'five_hour', 85, [], 0]);
    assert.equal(next(env, { now: new Date('2026-12-01T12:30:00Z') }).stop.kind, 'merged');
  });

  await t.test('a task with no brief', () => {
    const { env, repo, told } = setup(t, 'impl-nobrief');
    startTask(env, { taskId: 'DEMO-777', cwd: repo, type: 'feature', risk: 'low', title: 'No brief', profile: 'max' });
    newWorktree(env, { taskId: 'DEMO-777' });
    const stopped = flowNext(env, { taskId: 'DEMO-777', claude, implementer, implement: true });
    assert.deepEqual([stopOf(stopped), told().length], [['person', 'no_brief_to_implement', 'implementation'], 0]);
  });
});

test('a brief kept outside the repository is given in the prompt; a project with no implementer agent is started without one', (t) => {
  const { sb, env, repo, told } = setup(t, 'impl-recorded');
  // The project has no agent definition, and the task's brief is recorded, not on the branch.
  git(sb, repo, 'rm', '-q', '-r', '.claude/agents');
  git(sb, repo, 'commit', '-q', '-m', 'chore: no agents');
  startTask(env, { taskId: 'DEMO-778', cwd: repo, type: 'feature', risk: 'low', title: 'Recorded brief', profile: 'pro' });
  newWorktree(env, { taskId: 'DEMO-778' });
  const brief = { ...JSON.parse(readFileSync(path.join(repo, 'briefs', 'DEMO-001.json'), 'utf8')), task_id: 'DEMO-778', title: '記錄的 brief' };
  recordBrief(env, { taskId: 'DEMO-778', text: JSON.stringify(brief, null, 2) });
  const done = flowNext(env, { taskId: 'DEMO-778', claude, implementer, implement: true });
  assert.deepEqual([stopOf(done), did(done)], [['merged', 'accept_and_end', 'acceptance'], ['implement first: done, report PASS', 'finish merged']]);
  const [first] = told();
  assert.ok(first.prompt.includes('--- brief ---') && first.prompt.includes('記錄的 brief') && first.prompt.includes('do not add it to the change'));
  assert.ok(first.prompt.includes('one JSON object in the agent-report format'));
  assert.ok(!first.args.includes('--agent'));
  assert.deepEqual([first.args[first.args.indexOf('--model') + 1], runsOf(env, 'DEMO-778')[0].agent], ['sonnet', undefined]);
});

test('the arguments, the environment and the stream of an implementer session', () => {
  const args = implementerArgs({ prompt: 'p', model: 'opus', effort: 'high', agent: 'implementer' });
  assert.deepEqual(args.slice(0, 2), ['-p', 'p']);
  assert.deepEqual(args[args.indexOf('--disallowedTools') + 1].split(','), IMPLEMENT_DENIED);
  assert.ok(!args.includes('--dangerously-skip-permissions') && !args.includes('bypassPermissions'));
  assert.equal(implementerArgs({ prompt: 'p' }).includes('--agent'), false);

  // Being inside a Claude Code session, and settings that pick a model, are not passed on; the kit's own are.
  const env = implementerEnv({ CLAUDECODE: '1', CLAUDE_CODE_EFFORT_LEVEL: 'low', ANTHROPIC_MODEL: 'x', AGENTIC_METRICS_HOME: '/data', PATH: '/bin', ANTHROPIC_API_KEY: 'k' });
  assert.deepEqual(Object.keys(env).sort(), ['AGENTIC_METRICS_HOME', 'ANTHROPIC_API_KEY', 'PATH']);

  // A refused action is told once, whether the stream says it as it happens, in the result, or both.
  const stream = [
    { type: 'system', subtype: 'init', tools: ['Read'] },
    { type: 'system', subtype: 'permission_denied', tool_name: 'Bash', tool_use_id: 'a', tool_input: { command: 'curl example.invalid' } },
    'not json',
    { type: 'result', result: 'x', permission_denials: [{ tool_name: 'Bash', tool_use_id: 'a', tool_input: { command: 'curl example.invalid' } }, { tool_name: 'Write', tool_use_id: 'b', tool_input: { file_path: '/etc/hosts' } }, { tool_name: 'WebFetch' }] },
  ].map((o) => (typeof o === 'string' ? o : JSON.stringify(o))).join(LF);
  const read = readImplementerStream(stream);
  assert.deepEqual([read.denials, read.results.length, read.init.tools], [['Bash: curl example.invalid', 'Write: /etc/hosts', 'WebFetch'], 1, ['Read']]);
});

test('.asdk/implement.json: the defaults, a project\'s own values, and what is refused', (t) => {
  const sb = createSandbox(t, 'impl-config');
  const top = sb.join('專案 設定');
  mkdirSync(path.join(top, '.asdk'), { recursive: true });
  assert.deepEqual(loadImplementConfig(top), { agent: 'implementer', max_runs_per_task: 3, timeout_minutes: 20, allowed_tools: [...IMPLEMENT_DEFAULTS.allowed_tools] });
  const write = (value) => writeFileSync(path.join(top, '.asdk', 'implement.json'), typeof value === 'string' ? value : JSON.stringify(value));
  write(String.fromCharCode(0xfeff) + JSON.stringify({ schema_version: 1, agent: 'builder', timeout_minutes: 5, allowed_tools: ['Read', 'Bash(npm run build:*)'] }));
  assert.deepEqual(loadImplementConfig(top), { agent: 'builder', max_runs_per_task: 3, timeout_minutes: 5, allowed_tools: ['Read', 'Bash(npm run build:*)'] });
  for (const [value, says] of [
    ['{', 'is not valid JSON'],
    [{ schema_version: 2 }, 'schema_version must be 1'],
    [{ schema_version: 1, model: 'opus' }, 'unknown setting "model"'],
    [{ schema_version: 1, agent: '../x' }, 'agent must be the name'],
    [{ schema_version: 1, max_runs_per_task: 0 }, 'max_runs_per_task'],
    [{ schema_version: 1, timeout_minutes: 500 }, 'timeout_minutes'],
    [{ schema_version: 1, allowed_tools: [] }, 'allowed_tools'],
    [{ schema_version: 1, allowed_tools: ['Read,Write'] }, 'allowed_tools'],
  ]) {
    write(value);
    assert.throws(() => loadImplementConfig(top), (err) => err.message.includes(says), says);
  }
});
