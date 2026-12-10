// R5: what a person decides in the flow of a task: approve and merge, refuse, accept and end.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSandbox, git, runAsdk } from '../../test/helpers/sandbox.mjs';
import { setupDemo } from '../../tools/lib/demo.mjs';
import { loadConfig, saveConfig } from '../../collector/lib/registry.mjs';
import { endTask, loadTasks, startTask, verifyTask } from '../../collector/lib/tasks.mjs';
import { taskBrief } from '../../governance/gate/brief.mjs';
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

const record = (env, taskId = 'DEMO-001') => loadTasks(env).get(taskId);
const reviewsBy = (env, who) => record(env).verifications.filter((v) => v.check === 'review' && v.executor === who);
const stage = (flow, id) => flow.stages.find((s) => s.id === id);
const id12 = (id) => id.slice(0, 12);

test('a person approves the change they read and it is merged, though the branch moved meanwhile; then accepts it, and the task ends', (t) => {
  const { sb, env, repo, wt } = setup(t, 'person-whole', { risk: 'high' });
  append(path.join(wt, 'src', 'server.mjs'), '// a note');
  commit(sb, wt, 'feat: DEMO-001');
  report(env, repo, wt, sb, 'DEMO-001', ['src/server.mjs']);

  // High risk: a reviewer agent passes the change, and a person is asked. The flow and the page give the command.
  const asked = flowNext(env, { taskId: 'DEMO-001', claude });
  assert.deepEqual([stopOf(asked), did(asked)], [['person', 'review_owed', 'person_review'], ['finish reviews', 'review accept']]);
  const change = asked.flow.change_id;
  assert.equal(asked.stop.command, `asdk flow approve DEMO-001 --change ${id12(change)}`);
  const page = readFileSync(asked.stop.page, 'utf8');
  assert.ok(page.includes(`asdk flow approve DEMO-001 --change ${id12(change)}`) && page.includes(`asdk flow refuse DEMO-001 --change ${id12(change)} --reason`));
  assert.ok(!page.includes('asdk task verify') && page.includes(`The change on this page is ${id12(change)}.`));

  // What is not merged cannot be accepted.
  const early = runAsdk(sb, ['flow', 'accept', 'DEMO-001', '--completed-by', 'ai'], { env });
  assert.deepEqual([early.status, early.stderr.includes('task DEMO-001 is not merged into dev (it stands at: person_review)')], [1, true]);
  assert.equal(record(env).status, 'active');

  // A change that is not the one named: nothing is recorded. An id that is none, or no id: a usage error.
  const wrong = runAsdk(sb, ['flow', 'approve', 'DEMO-001', '--change', '0'.repeat(12), '--claude', FAKE], { env });
  assert.deepEqual([wrong.status, wrong.stderr.includes(`the change of DEMO-001 is ${id12(change)} now, not 000000000000`)], [1, true], wrong.stderr);
  assert.equal(runAsdk(sb, ['flow', 'approve', 'DEMO-001', '--change', 'abc'], { env }).status, 2);
  assert.equal(runAsdk(sb, ['flow', 'approve', 'DEMO-001'], { env }).status, 2);
  assert.equal(reviewsBy(env, 'human').length, 0);

  // Another task is merged while the person reads. The pass is of the change: the rebase gives it another commit,
  // the gate runs on that one, and no reviewer is started again.
  writeFileSync(path.join(repo, 'OTHER.md'), `another task${LF}`);
  commit(sb, repo, 'docs: another task');
  const ok = runAsdk(sb, ['flow', 'approve', 'DEMO-001', '--change', id12(change), '--claude', FAKE], { env });
  assert.equal(ok.status, 0, ok.stderr + ok.stdout);
  assert.ok(ok.stdout.startsWith(`recorded: a person passed change ${id12(change)} of DEMO-001, at commit ${id12(asked.flow.head)}`));
  assert.ok(ok.stdout.includes('ran wt finish: merged') && !ok.stdout.includes('ran reviewer agents'));
  assert.ok(ok.stdout.includes(`merged into dev. A person accepts the result and ends the task:${LF}  asdk flow accept DEMO-001 --completed-by <ai|ai_with_human_fixes|human>`));
  const merged = record(env);
  assert.deepEqual([merged.review_runs.length, merged.merged_change, merged.merged_sha === asked.flow.head], [1, change, false]);
  assert.deepEqual(reviewsBy(env, 'human').map((v) => [v.result, v.sha, v.change]), [['pass', asked.flow.head, change]]);
  assert.equal(merged.gate_runs.at(-1).sha, merged.merged_sha, 'the gate ran on the commit that was merged');

  // Again, and a refusal of what is merged: nothing is recorded.
  const again = runAsdk(sb, ['flow', 'approve', 'DEMO-001', '--change', id12(change), '--claude', FAKE], { env });
  assert.deepEqual([again.status, again.stdout.includes('recorded:'), again.stdout.includes('merged into dev.')], [0, false, true]);
  const late = runAsdk(sb, ['flow', 'refuse', 'DEMO-001', '--change', id12(change), '--reason', 'too late'], { env });
  assert.deepEqual([late.status, late.stdout.includes('is merged already: nothing was recorded')], [1, true]);
  assert.equal(reviewsBy(env, 'human').length, 1);

  // The person accepts what was merged, and the task ends. Again: nothing twice.
  assert.equal(runAsdk(sb, ['flow', 'accept', 'DEMO-001', '--completed-by', 'somebody'], { env }).status, 2);
  assert.equal(runAsdk(sb, ['flow', 'accept', 'DEMO-001'], { env }).status, 2);
  const accepted = runAsdk(sb, ['flow', 'accept', 'DEMO-001', '--completed-by', 'ai_with_human_fixes'], { env });
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.ok(accepted.stdout.includes('accepted: DEMO-001 has ended, completed by ai_with_human_fixes') && !accepted.stdout.includes('on record for it:'));
  const ended = record(env);
  assert.deepEqual([ended.status, ended.outcome, ended.completed_by, [...ended.flags].includes('duplicate_task_end')], ['ended', 'accepted', 'ai_with_human_fixes', false]);
  assert.deepEqual(ended.verifications.filter((v) => v.check === 'acceptance').map((v) => [v.result, v.executor, v.sha]), [['pass', 'human', stage(flowStatus(env, { taskId: 'DEMO-001' }), 'merge').evidence.merge_commit]]);
  const twice = runAsdk(sb, ['flow', 'accept', 'DEMO-001', '--completed-by', 'ai'], { env });
  assert.deepEqual([twice.status, twice.stdout.includes('had ended before (accepted): nothing was recorded')], [0, true]);
  assert.deepEqual([record(env).completed_by, [...record(env).flags].includes('duplicate_task_end')], ['ai_with_human_fixes', false]);
});

test('a person refuses a change and says why; a pass is not recorded for a change that was changed since it was read', (t) => {
  const { sb, env, repo, wt } = setup(t, 'person-refuse', { risk: 'high' });
  append(path.join(wt, 'src', 'server.mjs'), '// a note');
  commit(sb, wt, 'feat: DEMO-001');
  report(env, repo, wt, sb, 'DEMO-001', ['src/server.mjs']);
  const asked = flowNext(env, { taskId: 'DEMO-001', claude });
  assert.deepEqual(stopOf(asked), ['person', 'review_owed', 'person_review']);
  const first = asked.flow.change_id;

  // The refusal is recorded with its reason, and does not use up the one change the flow sends back by itself.
  assert.equal(runAsdk(sb, ['flow', 'refuse', 'DEMO-001', '--change', id12(first)], { env }).status, 2);
  const no = runAsdk(sb, ['flow', 'refuse', 'DEMO-001', '--change', id12(first), '--reason', 'the due date is not checked'], { env });
  assert.equal(no.status, 1, no.stderr);
  assert.ok(no.stdout.includes(`recorded: a person did not pass change ${id12(first)} of DEMO-001. It goes back to whoever implements: the due date is not checked`));
  const refused = flowStatus(env, { taskId: 'DEMO-001' });
  assert.deepEqual([stage(refused, 'person_review').state, stage(refused, 'person_review').reason, stage(refused, 'person_review').evidence.said, refused.counts.sent_back], ['failed', 'person_refused', 'the due date is not checked', []]);
  assert.deepEqual(reviewsBy(env, 'human').map((v) => [v.result, v.change, v.reason]), [['fail', first, 'the due date is not checked']]);

  // The flow runs nothing on a change a person refused, and says what the person said.
  const back = runAsdk(sb, ['flow', 'next', 'DEMO-001', '--claude', FAKE], { env });
  assert.equal(back.status, 1, back.stderr);
  assert.ok(back.stdout.includes('back to whoever implements: a person reviewed this change and did not pass it: the due date is not checked') && !back.stdout.includes('ran '));
  const same = runAsdk(sb, ['flow', 'refuse', 'DEMO-001', '--change', id12(first), '--reason', 'said again'], { env });
  assert.deepEqual([same.status, same.stdout.includes('is on record already: nothing was recorded'), reviewsBy(env, 'human').length], [1, true, 1]);

  // What is not committed is not reviewed.
  append(path.join(wt, 'src', 'server.mjs'), '// the due date is checked');
  const dirty = runAsdk(sb, ['flow', 'approve', 'DEMO-001', '--change', id12(first), '--claude', FAKE], { env });
  assert.deepEqual([dirty.status, dirty.stderr.includes('has uncommitted changes: a review is of a commit')], [1, true]);

  // The change is changed. The id the person read is of the change that was: a pass with it is not recorded.
  commit(sb, wt, 'fix: DEMO-001');
  const stale = runAsdk(sb, ['flow', 'approve', 'DEMO-001', '--change', id12(first), '--claude', FAKE], { env });
  const second = flowStatus(env, { taskId: 'DEMO-001' }).change_id;
  assert.notEqual(second, first);
  assert.deepEqual([stale.status, stale.stderr.includes(`the change of DEMO-001 is ${id12(second)} now, not ${id12(first)}`), stale.stderr.includes('Nothing was recorded.')], [1, true, true]);
  assert.deepEqual(reviewsBy(env, 'human').map((v) => v.result), ['fail']);

  // The new change is asked about anew: its report, a reviewer agent, and the person, who passes it.
  report(env, repo, wt, sb, 'DEMO-001', ['src/server.mjs']);
  const anew = flowNext(env, { taskId: 'DEMO-001', claude });
  assert.deepEqual([stopOf(anew), did(anew), anew.stop.command], [['person', 'review_owed', 'person_review'], ['finish reviews', 'review accept'], `asdk flow approve DEMO-001 --change ${id12(second)}`]);
  const ok = runAsdk(sb, ['flow', 'approve', 'DEMO-001', '--change', second, '--claude', FAKE, '--json'], { env });
  assert.equal(ok.status, 0, ok.stderr);
  const result = JSON.parse(ok.stdout);
  assert.deepEqual([result.review, result.stop.kind, did(result)], [{ recorded: true, why: null, change: second, head: anew.flow.head }, 'merged', ['finish merged']]);
});

test('a person overrules a review that failed, and the pass is on record once; accepting says what a task was merged without', (t) => {
  const { sb, env, repo, wt } = setup(t, 'person-accept');
  append(path.join(wt, 'src', 'server.mjs'), '// a note');
  commit(sb, wt, 'feat: DEMO-001');

  // Merged with wt finish and no checked report: a reviewer did not pass the change and proved nothing, and a person passes it.
  assert.equal(finishWorktree(env, { taskId: 'DEMO-001' }).reason, 'reviews');
  runReview(with_(env, 'named'), { taskId: 'DEMO-001', claude });
  const blocked = flowStatus(env, { taskId: 'DEMO-001' });
  assert.deepEqual([stage(blocked, 'agent_review').state, stage(blocked, 'person_review').reason, stage(blocked, 'person_review').command], ['failed', 'failed_review_stands', `asdk flow approve DEMO-001 --change ${id12(blocked.change_id)}`]);
  // The flow waits for the report, which nobody checked: the pass is recorded, and the flow says what is owed.
  const passed = runAsdk(sb, ['flow', 'approve', 'DEMO-001', '--change', id12(blocked.change_id), '--claude', FAKE], { env });
  assert.equal(passed.status, 1, passed.stderr);
  assert.ok(passed.stdout.startsWith('recorded: a person passed change') && passed.stdout.includes('not ready at report check: no report of this change was checked'));
  const once = runAsdk(sb, ['flow', 'approve', 'DEMO-001', '--change', id12(blocked.change_id), '--claude', FAKE], { env });
  assert.ok(once.stdout.startsWith(`a person's pass of change ${id12(blocked.change_id)} is on record, and no review failed after it: nothing was recorded`));
  assert.equal(reviewsBy(env, 'human').length, 1);
  // wt finish does not wait for the report, and counts the pass the flow recorded.
  assert.equal(finishWorktree(env, { taskId: 'DEMO-001' }).merged, true);

  // An acceptance check that failed is answered by the acceptance of the person; what the task was merged without is said.
  verifyTask(env, { taskId: 'DEMO-001', check: 'acceptance', result: 'fail', executor: 'human' });
  assert.deepEqual([stage(flowStatus(env, { taskId: 'DEMO-001' }), 'acceptance').state, stage(flowStatus(env, { taskId: 'DEMO-001' }), 'acceptance').reason], ['failed', 'acceptance_failed']);
  const accepted = runAsdk(sb, ['flow', 'accept', 'DEMO-001', '--completed-by', 'ai'], { env });
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.ok(accepted.stdout.includes('accepted: DEMO-001 has ended, completed by ai'));
  assert.ok(accepted.stdout.includes('on record for it: report check (merged with no checked report of the change)'), accepted.stdout);
  assert.deepEqual(record(env).verifications.filter((v) => v.check === 'acceptance').map((v) => v.result), ['fail', 'pass']);

  // An acceptance that passed is not recorded a second time; a task that was given up is not accepted.
  startTask(env, { taskId: 'DEMO-003', cwd: repo, type: 'feature', risk: 'low', title: 'A small thing', profile: 'max' });
  const small = newWorktree(env, { taskId: 'DEMO-003' }).path;
  append(path.join(small, 'src', 'todos.mjs'), '// a small thing');
  commit(sb, small, 'feat: DEMO-003');
  assert.equal(finishWorktree(env, { taskId: 'DEMO-003' }).merged, true);
  verifyTask(env, { taskId: 'DEMO-003', check: 'acceptance', result: 'pass', executor: 'human' });
  const low = JSON.parse(runAsdk(sb, ['flow', 'accept', 'DEMO-003', '--completed-by', 'human', '--json'], { env }).stdout);
  assert.deepEqual([low.ended, low.without, record(env, 'DEMO-003').verifications.filter((v) => v.check === 'acceptance').length, record(env, 'DEMO-003').outcome], [true, [], 1, 'accepted']);
  startTask(env, { taskId: 'DEMO-004', cwd: repo, type: 'feature', risk: 'low', title: 'Given up', profile: 'max' });
  endTask(env, { taskId: 'DEMO-004', outcome: 'abandoned' });
  const gone = runAsdk(sb, ['flow', 'accept', 'DEMO-004', '--completed-by', 'ai'], { env });
  assert.deepEqual([gone.status, gone.stdout.includes('had ended before (abandoned): nothing was recorded'), record(env, 'DEMO-004').outcome], [1, true, 'abandoned']);
});
