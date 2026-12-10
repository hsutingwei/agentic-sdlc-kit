// R5: `asdk flow next` goes on with a task as far as a machine can, and says why it stopped.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSandbox, git, runAsdk } from '../../test/helpers/sandbox.mjs';
import { setupDemo } from '../../tools/lib/demo.mjs';
import { loadConfig, saveConfig } from '../../collector/lib/registry.mjs';
import { loadTasks, startTask, verifyTask } from '../../collector/lib/tasks.mjs';
import { recordBrief, taskBrief } from '../../governance/gate/brief.mjs';
import { runReview } from '../../governance/review/run.mjs';
import { flowStatus } from '../lib/flow.mjs';
import { flowNext } from '../lib/flow-next.mjs';
import { briefHashes, checkTaskReport } from '../lib/report-check.mjs';
import { finishWorktree, newWorktree } from '../lib/worktree.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'fixtures', 'fake-reviewer.mjs');
const claude = { command: process.execPath, args: [FAKE] };
const LF = String.fromCharCode(10);

/** A demo project in a folder with a Chinese name and a space, with one task started and its worktree made. */
function setup(t, label, { taskId = 'DEMO-001', risk = 'low' } = {}) {
  const sb = createSandbox(t, label);
  const repo = sb.join('專案 demo-api');
  const env = { ...sb.env, FAKE_REVIEW_MODE: 'accept' };
  setupDemo(env, { target: repo });
  const config = loadConfig(env);
  config.worktrees = { root: sb.join('工作 樹') };
  saveConfig(env, config);
  startTask(env, { taskId, cwd: repo, type: 'feature', risk, title: 'Add due dates', estimateHours: 6, profile: 'max' });
  const wt = newWorktree(env, { taskId }).path;
  return { sb, env, repo, wt, taskId };
}

const commit = (sb, dir, message) => {
  git(sb, dir, 'add', '-A');
  git(sb, dir, 'commit', '-q', '-m', message);
  return git(sb, dir, 'rev-parse', 'HEAD').trim();
};
const append = (file, text) => writeFileSync(file, `${existsSync(file) ? readFileSync(file, 'utf8') : ''}${text}${LF}`);
const did = (result) => result.steps.map((s) => `${s.did} ${s.result}`);
const stopOf = (result) => [result.stop.kind, result.stop.reason, result.stop.stage];
const with_ = (env, mode) => ({ ...env, FAKE_REVIEW_MODE: mode });

/** Checks a report that agrees with the commit the worktree is at. */
function report(env, repo, wt, sb, taskId, files) {
  const task = loadTasks(env).get(taskId);
  const brief = taskBrief(env, { repo, ref: 'refs/heads/dev', task });
  const text = JSON.stringify({
    schema_version: 1,
    task_id: taskId,
    brief_sha256: [...briefHashes(brief.text)][0],
    agent: { role: 'implementer', tool: 'claude-code' },
    status: 'completed',
    head_sha: git(sb, wt, 'rev-parse', 'HEAD').trim(),
    changed_files: files,
    acceptance: brief.brief.acceptance_criteria.map((c) => ({ id: c.id, status: 'met', evidence: 'a test of it passes' })),
    checks: [],
    summary: 'Done.',
  });
  assert.equal(checkTaskReport(env, { taskId, text }).verdict, 'PASS');
}

test('a low-risk change goes from its commit to the merge in one go; a medium one waits for its report and its review', (t) => {
  const { sb, env, repo, wt } = setup(t, 'next-whole');

  // Nothing committed: there is nothing for a machine to do.
  const empty = flowNext(env, { taskId: 'DEMO-001', claude });
  assert.deepEqual([stopOf(empty), did(empty)], [['implementer', 'no_commits', 'implementation'], []]);

  // The HTTP layer is medium risk: the flow waits for a checked report, which wt finish does not.
  append(path.join(wt, 'src', 'server.mjs'), '// a note');
  commit(sb, wt, 'feat: DEMO-001');
  const unreported = flowNext(env, { taskId: 'DEMO-001', claude });
  assert.deepEqual([stopOf(unreported), did(unreported), unreported.stop.command], [['implementer', 'no_report', 'report'], [], "asdk agent-report check DEMO-001 --file <the agent's reply>"]);
  const shown = runAsdk(sb, ['flow', 'next', 'DEMO-001', '--claude', FAKE], { env });
  assert.equal(shown.status, 1, shown.stderr);
  assert.ok(shown.stdout.includes('not ready at report check: no report of this change was checked'));

  // With the report: the gate, a reviewer agent that passes the commit, and the merge.
  report(env, repo, wt, sb, 'DEMO-001', ['src/server.mjs']);
  const done = flowNext(env, { taskId: 'DEMO-001', claude });
  assert.deepEqual([stopOf(done), did(done)], [['merged', 'accept_and_end', 'acceptance'], ['finish reviews', 'review accept', 'finish merged']]);
  assert.ok(done.stop.command.startsWith('asdk task end DEMO-001 --outcome accepted'));
  // Again: nothing is done twice.
  const again = runAsdk(sb, ['flow', 'next', 'DEMO-001', '--claude', FAKE], { env });
  assert.equal(again.status, 0, again.stderr);
  assert.ok(again.stdout.includes('merged into dev. A person accepts the result and ends the task:') && !again.stdout.includes('ran wt finish'));

  // A low-risk task is asked for no report and no review.
  startTask(env, { taskId: 'DEMO-003', cwd: repo, type: 'feature', risk: 'low', title: 'A small thing', profile: 'max' });
  const small = newWorktree(env, { taskId: 'DEMO-003' }).path;
  append(path.join(small, 'src', 'todos.mjs'), '// a small thing');
  commit(sb, small, 'feat: DEMO-003');
  const low = runAsdk(sb, ['flow', 'next', 'DEMO-003', '--json'], { env });
  assert.equal(low.status, 0, low.stderr);
  assert.deepEqual([stopOf(JSON.parse(low.stdout)), did(JSON.parse(low.stdout))], [['merged', 'accept_and_end', 'acceptance'], ['finish merged']]);
});

test('a proven finding sends the change back once; the second time a person decides', (t) => {
  const { sb, env, repo, wt } = setup(t, 'next-back');
  append(path.join(wt, 'src', 'server.mjs'), '// a note');
  commit(sb, wt, 'feat: DEMO-001');
  report(env, repo, wt, sb, 'DEMO-001', ['src/server.mjs']);

  // The reviewer proves a finding with a failing test: back to whoever implements, and on record.
  const back = flowNext(with_(env, 'prove'), { taskId: 'DEMO-001', claude });
  assert.deepEqual([stopOf(back), did(back), back.stop.sent_back, back.stop.already], [['implementer', 'finding', 'agent_review'], ['finish reviews', 'review concerns'], true, undefined]);
  assert.ok(back.stop.notes.length === 1 && existsSync(back.stop.notes[0]) && back.stop.notes[0].endsWith('note.md'));
  const first = flowStatus(env, { taskId: 'DEMO-001' });
  assert.deepEqual(first.counts.sent_back.map((b) => [b.reason, b.change]), [['finding', first.change_id]]);

  // Run again with nothing changed: the same answer, no second record, and no second reviewer.
  const same = runAsdk(sb, ['flow', 'next', 'DEMO-001', '--claude', FAKE], { env: with_(env, 'prove') });
  assert.equal(same.status, 1, same.stderr);
  assert.ok(same.stdout.includes('sent back to whoever implements (as before: the change has not changed since): a reviewer agent proved a finding that has to be acted on'));
  assert.ok(same.stdout.includes('what the reviewer found: ') && !same.stdout.includes('ran reviewer agents'));
  assert.deepEqual([flowStatus(env, { taskId: 'DEMO-001' }).counts.sent_back.length, flowStatus(env, { taskId: 'DEMO-001' }).counts.reviewer_runs], [1, 1]);

  // Another version of the change, and a reviewer proves a finding again: the flow does not send back twice.
  append(path.join(wt, 'src', 'server.mjs'), '// mended');
  commit(sb, wt, 'fix: DEMO-001');
  assert.deepEqual(stopOf(flowNext(with_(env, 'prove'), { taskId: 'DEMO-001', claude })), ['implementer', 'no_report', 'report'], 'a report of the version before is not a report of this one');
  report(env, repo, wt, sb, 'DEMO-001', ['src/server.mjs']);
  const second = flowNext(with_(env, 'prove'), { taskId: 'DEMO-001', claude });
  assert.deepEqual([stopOf(second), second.stop.would_send_back, did(second)], [['person', 'sent_back_before', 'agent_review'], 'finding', ['finish reviews', 'review concerns']]);
  assert.equal(flowStatus(env, { taskId: 'DEMO-001' }).counts.sent_back.length, 1);
  const told = runAsdk(sb, ['flow', 'next', 'DEMO-001', '--claude', FAKE], { env: with_(env, 'prove') });
  assert.equal(told.status, 3, told.stderr);
  assert.ok(told.stdout.includes('waits for a person at agent review: a reviewer agent proved a finding, and the flow has sent a change of this task back before: a person decides'));

  // The person passes the commit, and the flow merges it.
  verifyTask(env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'human', sha: second.flow.head });
  assert.deepEqual(stopOf(flowNext(env, { taskId: 'DEMO-001', claude })), ['merged', 'accept_and_end', 'acceptance']);
});

test('a gate that fails is run once more: failing twice sends back, passing the second time does not', (t) => {
  const { sb, env, wt } = setup(t, 'next-gate');

  // A unit test that fails the first time it runs and passes after: the gate wavers on one commit.
  const flag = sb.join('旗標 flag.txt');
  const flaky = [
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { existsSync, writeFileSync } from 'node:fs';",
    `const flag = ${JSON.stringify(flag)};`,
    "test('passes the second time', () => {",
    '  const first = !existsSync(flag);',
    "  if (first) writeFileSync(flag, 'ran');",
    '  assert.equal(first, false);',
    '});',
  ].join(LF);
  writeFileSync(path.join(wt, 'test', 'unit', 'wavers.test.mjs'), flaky + LF);
  const wavering = commit(sb, wt, 'test: DEMO-001');
  const passed = flowNext(env, { taskId: 'DEMO-001', claude });
  assert.deepEqual([stopOf(passed), did(passed)], [['merged', 'accept_and_end', 'acceptance'], ['finish gate', 'finish merged']]);
  const task = loadTasks(env).get('DEMO-001');
  assert.deepEqual([task.gate_runs.filter((run) => run.sha === wavering).map((run) => run.result), task.sent_back], [['fail', 'pass'], []]);

  // A file that does not parse fails both times: the change goes back, once.
  startTask(env, { taskId: 'DEMO-003', cwd: sb.join('專案 demo-api'), type: 'feature', risk: 'low', title: 'Broken', profile: 'max' });
  const broken = newWorktree(env, { taskId: 'DEMO-003' }).path;
  append(path.join(broken, 'src', 'todos.mjs'), 'export const broken = ;');
  const bad = commit(sb, broken, 'feat: DEMO-003');
  const back = flowNext(env, { taskId: 'DEMO-003', claude });
  assert.deepEqual([stopOf(back), did(back), back.stop.sent_back], [['implementer', 'gate', 'gate'], ['finish gate', 'finish gate'], true]);
  const twice = loadTasks(env).get('DEMO-003');
  assert.deepEqual([twice.gate_runs.map((run) => run.result), twice.sent_back.map((b) => [b.reason, b.sha])], [['fail', 'fail'], [['gate', bad]]]);
  // Asked again, the gate is not run a third time.
  const asked = runAsdk(sb, ['flow', 'next', 'DEMO-003'], { env });
  assert.equal(asked.status, 1, asked.stderr);
  assert.ok(asked.stdout.includes('sent back to whoever implements (as before: the change has not changed since): gate G1 failed twice on this commit'));
  assert.equal(loadTasks(env).get('DEMO-003').gate_runs.length, 2);

  // Mended, and it fails again for another reason: a person decides.
  writeFileSync(path.join(broken, 'src', 'todos.mjs'), readFileSync(path.join(broken, 'src', 'todos.mjs'), 'utf8').split('export const broken = ;').join('export const broken = );'));
  commit(sb, broken, 'fix: DEMO-003');
  const second = flowNext(env, { taskId: 'DEMO-003', claude });
  assert.deepEqual([stopOf(second), second.stop.would_send_back, loadTasks(env).get('DEMO-003').sent_back.length], [['person', 'sent_back_before', 'gate'], 'gate', 1]);
});

test('reviewers: one that gives no verdict is not a failed review, one that proves nothing is for a person, and there is a limit', (t) => {
  const { sb, env, repo, wt } = setup(t, 'next-reviews');
  append(path.join(wt, 'src', 'server.mjs'), '// a note');
  commit(sb, wt, 'feat: DEMO-001');
  report(env, repo, wt, sb, 'DEMO-001', ['src/server.mjs']);

  // An answer that is no verdict: the review is still owed, and the flow does not start another by itself.
  const silent = flowNext(with_(env, 'garbage'), { taskId: 'DEMO-001', claude });
  assert.deepEqual([stopOf(silent), did(silent)], [['person', 'reviewer_no_verdict', 'agent_review'], ['finish reviews', 'review invalid']]);
  assert.deepEqual([silent.flow.stages.find((s) => s.id === 'agent_review').state, silent.flow.counts.reviewer_runs], ['owed', 1]);
  const waiting = runAsdk(sb, ['flow', 'next', 'DEMO-001', '--claude', FAKE], { env });
  assert.equal(waiting.status, 3, waiting.stderr);
  assert.ok(waiting.stdout.includes('waits for a person at agent review: the last reviewer run ended without a verdict') && !waiting.stdout.includes('ran reviewer agents'));

  // A person starts one by hand. It does not pass the commit and proves nothing: a person reads it, with the page.
  runReview(with_(env, 'named'), { taskId: 'DEMO-001', claude });
  const unproven = flowNext(env, { taskId: 'DEMO-001', claude });
  assert.deepEqual([stopOf(unproven), did(unproven), unproven.flow.counts.sent_back], [['person', 'review_not_proven', 'agent_review'], [], []]);
  assert.ok(existsSync(unproven.stop.page) && unproven.stop.notes[0].endsWith('note.md'));

  // Another task is merged meanwhile. The review that did not pass is a review of the change, whatever commit
  // a rebase would give it: nothing is run, and the answer is the one it was.
  writeFileSync(path.join(repo, '.asdk', 'review.json'), JSON.stringify({ schema_version: 1, max_runs_per_task: 2 }));
  commit(sb, repo, 'chore: a limit on reviewer runs');
  const rebased = flowNext(env, { taskId: 'DEMO-001', claude });
  assert.deepEqual([stopOf(rebased), did(rebased), rebased.flow.head === unproven.flow.head, rebased.flow.change_id], [['person', 'review_not_proven', 'agent_review'], [], true, unproven.flow.change_id]);

  // The limit of the project is two runs. The change is changed, so its reviews are asked for anew: the flow
  // may not start a third reviewer.
  append(path.join(wt, 'src', 'server.mjs'), '// another note');
  commit(sb, wt, 'fix: DEMO-001');
  report(env, repo, wt, sb, 'DEMO-001', ['src/server.mjs']);
  const capped = flowNext(env, { taskId: 'DEMO-001', claude });
  assert.deepEqual([stopOf(capped), did(capped), capped.stop.limit, capped.stop.reviewer_runs], [['person', 'review_limit', 'agent_review'], ['finish reviews'], 2, 2]);
  assert.notEqual(capped.flow.head, unproven.flow.head);
  const said = runAsdk(sb, ['flow', 'next', 'DEMO-001', '--claude', FAKE], { env });
  assert.equal(said.status, 3, said.stderr);
  assert.ok(said.stdout.includes('the task has had 2 reviewer runs, and the limit is 2 (max_runs_per_task in .asdk/review.json)'));
});

test('a brief recorded for a task: the scope is checked by it, a branch cannot reach it, and a changed file is refused', (t) => {
  const { sb, env, repo, wt } = setup(t, 'next-brief', { taskId: 'DEMO-002', risk: 'high' });
  const briefOf = (allowed) => JSON.stringify({
    schema_version: 1,
    task_id: 'DEMO-002',
    project_id: 'demo-api',
    title: 'A task whose brief is not on the integration branch',
    goal: 'The list is sorted.',
    type: 'feature',
    risk: 'high',
    assignment: { role: 'implementer', model_tier: 'standard' },
    scope: { allowed_paths: allowed },
    acceptance_criteria: [{ id: 'AC1', text: 'The list is sorted by its title.' }],
    base_branch: 'dev',
  }, null, 2);

  // High risk and no brief anywhere: the flow waits for a person, and says how one is given.
  append(path.join(wt, 'src', 'todos.mjs'), '// sorted');
  append(path.join(wt, 'README.md'), 'a line outside the scope');
  commit(sb, wt, 'feat: DEMO-002');
  const none = flowNext(env, { taskId: 'DEMO-002', claude });
  assert.deepEqual([stopOf(none), none.stop.command, did(none)], [['person', 'no_brief', 'brief'], 'asdk flow brief DEMO-002 --file <the brief>', []]);

  // Recorded from a file in a folder with a Chinese name. A brief of another task is refused.
  const file = sb.join('簡報 資料夾.json');
  writeFileSync(file, briefOf(['src/**']).split('DEMO-002').join('DEMO-009'));
  const wrong = runAsdk(sb, ['flow', 'brief', 'DEMO-002', '--file', file], { env });
  assert.deepEqual([wrong.status, wrong.stderr.includes('the brief is the brief of DEMO-009, not DEMO-002')], [1, true]);
  writeFileSync(file, briefOf(['src/**']));
  const recorded = runAsdk(sb, ['flow', 'brief', 'DEMO-002', '--file', file], { env });
  assert.equal(recorded.status, 0, recorded.stderr);
  assert.ok(recorded.stdout.startsWith('recorded the brief of DEMO-002: 1 acceptance criterion, 1 allowed path ('));
  const briefed = flowStatus(env, { taskId: 'DEMO-002' });
  assert.deepEqual([briefed.stages[0].state, briefed.stages[0].evidence], ['passed', { recorded: 1, criteria: 1 }]);

  // wt finish checks the scope by it: the file outside waits for a person.
  report(env, repo, wt, sb, 'DEMO-002', ['README.md', 'src/todos.mjs']);
  const outside = flowNext(env, { taskId: 'DEMO-002', claude });
  assert.deepEqual([stopOf(outside), did(outside), outside.flow.stages[3].evidence.outside_scope], [['person', 'outside_scope', 'gate'], ['finish scope'], 1]);
  assert.ok(existsSync(outside.stop.page));

  // The kept text is what was recorded: one that was changed afterwards judges nothing.
  const kept = path.join(env.AGENTIC_METRICS_HOME, 'briefs', 'demo-api', 'DEMO-002', `${loadTasks(env).get('DEMO-002').briefs[0].sha256}.json`);
  const text = readFileSync(kept, 'utf8');
  writeFileSync(kept, text.split('src/**').join('**'));
  assert.deepEqual([flowStatus(env, { taskId: 'DEMO-002' }).stages[0].state, flowStatus(env, { taskId: 'DEMO-002' }).stages[0].reason], ['failed', 'brief_invalid']);
  assert.throws(() => finishWorktree(env, { taskId: 'DEMO-002' }), /was changed after it was recorded/);
  writeFileSync(kept, text);

  // A wider brief is another record, and it is said. The reviewer agent reads the recorded brief; high risk asks for a person too.
  recordBrief(env, { taskId: 'DEMO-002', text: briefOf(['src/**', 'README.md']) });
  assert.deepEqual(flowStatus(env, { taskId: 'DEMO-002' }).stages[0].evidence, { recorded: 2, criteria: 1 });
  assert.ok(runAsdk(sb, ['flow', 'status', 'DEMO-002'], { env }).stdout.includes('recorded for the task (2 times, the last one counts), 1 acceptance criterion'));
  report(env, repo, wt, sb, 'DEMO-002', ['README.md', 'src/todos.mjs']);
  const reviewed = flowNext(env, { taskId: 'DEMO-002', claude });
  assert.deepEqual([stopOf(reviewed), did(reviewed)], [['person', 'review_owed', 'person_review'], ['review accept']], 'the gate passed on this commit already: the reviewer is next');
  verifyTask(env, { taskId: 'DEMO-002', check: 'review', result: 'pass', executor: 'human', sha: reviewed.flow.head });
  assert.deepEqual([stopOf(flowNext(env, { taskId: 'DEMO-002', claude })), flowStatus(env, { taskId: 'DEMO-002' }).stages[0].evidence], [['merged', 'accept_and_end', 'acceptance'], { read_at_merge: true }]);
});
