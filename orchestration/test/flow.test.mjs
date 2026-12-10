// R5: where a task stands in its flow, read from the records and the repository.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSandbox, git, runAsdk } from '../../test/helpers/sandbox.mjs';
import { setupDemo } from '../../tools/lib/demo.mjs';
import { loadConfig, saveConfig } from '../../collector/lib/registry.mjs';
import { endTask, startTask, verifyTask } from '../../collector/lib/tasks.mjs';
import { readBrief } from '../../governance/gate/brief.mjs';
import { runReview } from '../../governance/review/run.mjs';
import { flowOf, flowStatus, STAGES, STATES } from '../lib/flow.mjs';
import { briefHashes, checkTaskReport } from '../lib/report-check.mjs';
import { finishWorktree, newWorktree } from '../lib/worktree.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'fixtures', 'fake-reviewer.mjs');
const claude = { command: process.execPath, args: [FAKE] };
const LF = String.fromCharCode(10);

/** A demo project in a folder with a Chinese name and a space, with DEMO-001 started and its worktree made. */
function setup(t, label, { risk = 'low' } = {}) {
  const sb = createSandbox(t, label);
  const repo = sb.join('專案 demo-api');
  const env = { ...sb.env, FAKE_REVIEW_MODE: 'prove' };
  setupDemo(env, { target: repo });
  const config = loadConfig(env);
  config.worktrees = { root: sb.join('工作 樹') };
  saveConfig(env, config);
  startTask(env, { taskId: 'DEMO-001', cwd: repo, type: 'feature', risk, title: 'Add due dates', estimateHours: 6, profile: 'max' });
  const wt = newWorktree(env, { taskId: 'DEMO-001' }).path;
  return { sb, env, repo, wt };
}

const commit = (sb, dir, message) => {
  git(sb, dir, 'add', '-A');
  git(sb, dir, 'commit', '-q', '-m', message);
  return git(sb, dir, 'rev-parse', 'HEAD').trim();
};
const states = (flow) => Object.fromEntries(flow.stages.map((s) => [s.id, s.state]));
const stage = (flow, id) => flow.stages.find((s) => s.id === id);

/** A report that agrees with the commit and the brief. */
function reportOf(env, repo, sha, files) {
  const brief = readBrief(env, { repo, ref: 'refs/heads/dev', taskId: 'DEMO-001' });
  return JSON.stringify({
    schema_version: 1,
    task_id: 'DEMO-001',
    brief_sha256: [...briefHashes(brief.text)][0],
    agent: { role: 'implementer', tool: 'claude-code' },
    status: 'completed',
    head_sha: sha,
    changed_files: files,
    acceptance: brief.brief.acceptance_criteria.map((c) => ({ id: c.id, status: 'met', evidence: 'a test of it passes' })),
    checks: [],
    summary: 'Done.',
  });
}

test('a task from its first commit to its end: each stage passes by what the records hold', (t) => {
  const { sb, env, repo, wt } = setup(t, 'flow-whole');

  // Nothing is committed yet. A low-risk task with a brief has its brief; the change is owed.
  const empty = flowStatus(env, { taskId: 'DEMO-001' });
  assert.deepEqual(empty.stages.map((s) => s.id), STAGES);
  assert.ok(empty.stages.every((s) => STATES.includes(s.state)));
  assert.deepEqual([empty.at, empty.risk, stage(empty, 'implementation').reason, stage(empty, 'report').state], ['implementation', { declared: 'low', effective: 'low' }, 'no_commits', 'not_required']);
  assert.deepEqual(stage(empty, 'brief').evidence, { file: 'briefs/DEMO-001.json', criteria: 3 });

  // A change that touches the HTTP layer: medium risk by the project's rules, so a checked report is asked for.
  const server = path.join(wt, 'src', 'server.mjs');
  writeFileSync(server, `${readFileSync(server, 'utf8')}// a note${LF}`);
  writeFileSync(path.join(wt, 'src', '到期日.mjs'), `export const due = 1;${LF}`);
  const first = commit(sb, wt, 'feat: DEMO-001');
  const made = flowStatus(env, { taskId: 'DEMO-001' });
  // The report is owed and nothing waits for it yet, so the task stands at the gate, which wt finish does wait for.
  assert.deepEqual([made.at, made.head, made.risk.effective], ['gate', first, 'medium']);
  const early = runAsdk(sb, ['flow', 'status', 'DEMO-001'], { env }).stdout;
  assert.ok(early.includes('no report of this change was checked  [wt finish does not wait for this]') && early.includes(`stands at: gate and scope, which the kit can go on with${LF}  asdk wt finish DEMO-001${LF}also owed, and nothing waits for it yet: report check`));
  assert.equal(early.includes('not merged yet  ['), false);
  assert.deepEqual(states(made), { brief: 'passed', implementation: 'passed', report: 'owed', gate: 'owed', agent_review: 'owed', person_review: 'not_required', merge: 'owed', acceptance: 'owed' });
  assert.deepEqual(stage(made, 'implementation').evidence, { commit: first, commits: 1, files: 2 });
  assert.deepEqual([stage(made, 'report').held, stage(made, 'report').owed_by, stage(made, 'gate').held, stage(made, 'gate').owed_by, stage(made, 'gate').evidence], [false, 'implementer', true, 'machine', { gate: 'G2' }]);

  // The report is checked on the commit the agent handed back.
  assert.equal(checkTaskReport(env, { taskId: 'DEMO-001', text: reportOf(env, repo, first, ['src/server.mjs', 'src/到期日.mjs']) }).verdict, 'PASS');
  const reported = flowStatus(env, { taskId: 'DEMO-001' });
  assert.deepEqual([reported.at, stage(reported, 'report').state, stage(reported, 'report').evidence.same_commit], ['gate', 'passed', true]);

  // Another task is merged meanwhile, so wt finish gives the change another commit. The report check still counts: it is the same change.
  writeFileSync(path.join(repo, 'NOTES.md'), `another task${LF}`);
  commit(sb, repo, 'docs: another task');
  assert.equal(stage(flowStatus(env, { taskId: 'DEMO-001' }), 'implementation').evidence.behind, 1);
  assert.equal(finishWorktree(env, { taskId: 'DEMO-001' }).reason, 'reviews');
  const gated = flowStatus(env, { taskId: 'DEMO-001' });
  assert.notEqual(gated.head, first);
  assert.deepEqual(states(gated), { brief: 'passed', implementation: 'passed', report: 'passed', gate: 'passed', agent_review: 'owed', person_review: 'not_required', merge: 'owed', acceptance: 'owed' });
  assert.deepEqual([stage(gated, 'report').evidence.commit, stage(gated, 'report').evidence.same_commit], [first, false]);
  assert.deepEqual([stage(gated, 'gate').evidence.gate, stage(gated, 'gate').evidence.scope, stage(gated, 'gate').reason], ['G2', 'inside', null]);
  assert.deepEqual([gated.at, stage(gated, 'agent_review').reason, stage(gated, 'agent_review').command, stage(gated, 'merge').reason], ['agent_review', 'reviews_missing', 'asdk review run --task DEMO-001', 'refused_reviews']);
  assert.deepEqual(stage(gated, 'agent_review').evidence.short, { agent: 0, agent_or_person: 1 });

  // What a person reads.
  const shown = runAsdk(sb, ['flow', 'status', 'DEMO-001'], { env });
  assert.equal(shown.status, 0, shown.stderr);
  const lines = shown.stdout.split(LF);
  assert.ok(lines[0].startsWith('DEMO-001  demo-api  Add due dates') && lines[1].startsWith('risk low, medium by the files it changes; branch '));
  assert.ok(lines.some((line) => line.startsWith('  3 report check') && line.includes(`passed`) && line.includes(`on ${first.slice(0, 12)}, which carries the same change`)));
  assert.ok(lines.some((line) => line.startsWith('> 5 agent review') && line.includes('still owed: 1 by an agent or a person')));
  assert.ok(shown.stdout.includes(`stands at: agent review, which the kit can go on with${LF}  asdk review run --task DEMO-001`));
  assert.deepEqual(JSON.parse(runAsdk(sb, ['flow', 'status', 'DEMO-001', '--json'], { env }).stdout), JSON.parse(JSON.stringify(gated)));

  // A reviewer agent does not pass the commit: the review failed, and only a person goes on from there.
  runReview(env, { taskId: 'DEMO-001', claude });
  const failed = flowStatus(env, { taskId: 'DEMO-001' });
  assert.deepEqual([failed.at, stage(failed, 'agent_review').state, stage(failed, 'agent_review').owed_by, stage(failed, 'person_review').state, stage(failed, 'person_review').reason], ['agent_review', 'failed', 'person', 'waiting_person', 'failed_review_stands']);
  assert.deepEqual(stage(failed, 'agent_review').evidence.reviewer_runs, { done: 1, no_verdict: 0, act_on: 1, proven: 1 });

  // The person passes it, and it merges. The report of the commit before the rebase is still the report of what merged.
  verifyTask(env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'human', sha: gated.head });
  assert.deepEqual([flowStatus(env, { taskId: 'DEMO-001' }).at, states(flowStatus(env, { taskId: 'DEMO-001' })).person_review], ['merge', 'passed']);
  assert.equal(finishWorktree(env, { taskId: 'DEMO-001' }).merged, true);
  const merged = flowStatus(env, { taskId: 'DEMO-001' });
  assert.deepEqual(states(merged), { brief: 'passed', implementation: 'passed', report: 'passed', gate: 'passed', agent_review: 'passed', person_review: 'passed', merge: 'passed', acceptance: 'waiting_person' });
  assert.deepEqual([merged.merged, merged.at, merged.head, stage(merged, 'report').evidence.commit, stage(merged, 'report').evidence.same_commit, stage(merged, 'brief').evidence], [true, 'acceptance', gated.head, first, false, { read_at_merge: true }]);
  assert.equal(stage(merged, 'gate').evidence.scope, 'inside');
  assert.ok(stage(merged, 'acceptance').command.startsWith('asdk flow accept DEMO-001 --completed-by'));

  endTask(env, { taskId: 'DEMO-001', outcome: 'accepted', completedBy: 'ai' });
  const ended = flowStatus(env, { taskId: 'DEMO-001' });
  assert.deepEqual([ended.at, ended.ended.outcome, stage(ended, 'acceptance').state, stage(ended, 'acceptance').evidence.completed_by], [null, 'accepted', 'passed', 'ai']);
  assert.ok(runAsdk(sb, ['flow', 'status', 'DEMO-001'], { env }).stdout.includes('the task has ended: accepted'));
});

test('a change that is not ready: uncommitted work, a conflict, a failed gate, files outside the scope', (t) => {
  const { sb, env, repo, wt } = setup(t, 'flow-stops');
  const todos = path.join(wt, 'src', 'todos.mjs');
  const original = readFileSync(todos, 'utf8');

  // The same first line changed on both sides: wt finish stops at the rebase, and the change goes back to whoever implements.
  writeFileSync(todos, `// the task's line${LF}${original}`);
  const mine = commit(sb, wt, 'feat: DEMO-001');
  writeFileSync(path.join(repo, 'src', 'todos.mjs'), `// another task's line${LF}${original}`);
  commit(sb, repo, 'feat: another task');
  assert.throws(() => finishWorktree(env, { taskId: 'DEMO-001' }), /hit conflicts/);
  const conflict = flowStatus(env, { taskId: 'DEMO-001' });
  assert.deepEqual([conflict.at, stage(conflict, 'implementation').state, stage(conflict, 'implementation').reason, stage(conflict, 'implementation').owed_by, conflict.head], ['implementation', 'failed', 'conflict', 'implementer', mine]);
  assert.ok(runAsdk(sb, ['flow', 'status', 'DEMO-001'], { env }).stdout.includes('the rebase onto dev hit conflicts, and the branch has not changed since'));

  // Work that is not committed is not a change yet.
  git(sb, wt, 'reset', '-q', '--hard', 'dev');
  writeFileSync(todos, `${readFileSync(todos, 'utf8')}export const broken = ;${LF}`);
  writeFileSync(path.join(wt, 'README.md'), `outside the scope${LF}`);
  assert.equal(stage(flowStatus(env, { taskId: 'DEMO-001' }), 'implementation').reason, 'no_commits');
  commit(sb, wt, 'feat: DEMO-001, again');
  writeFileSync(path.join(wt, 'left.txt'), 'x');
  assert.deepEqual([stage(flowStatus(env, { taskId: 'DEMO-001' }), 'implementation').state, stage(flowStatus(env, { taskId: 'DEMO-001' }), 'implementation').reason], ['owed', 'uncommitted']);
  rmSync(path.join(wt, 'left.txt'));
  // The conflict was of the commit before: with another commit on the branch it is no longer said.
  assert.equal(stage(flowStatus(env, { taskId: 'DEMO-001' }), 'implementation').state, 'passed');

  // A file that does not parse: the gate fails on this commit.
  assert.equal(finishWorktree(env, { taskId: 'DEMO-001' }).reason, 'gate');
  const red = flowStatus(env, { taskId: 'DEMO-001' });
  assert.deepEqual([red.at, stage(red, 'gate').state, stage(red, 'gate').reason, stage(red, 'gate').owed_by, stage(red, 'merge').reason], ['gate', 'failed', 'gate_failed', 'implementer', 'refused_gate']);

  // Mended. The gate passes, and a file outside the scope of the brief waits for a person.
  writeFileSync(todos, readFileSync(todos, 'utf8').split(`export const broken = ;${LF}`).join(`export const mended = 1;${LF}`));
  commit(sb, wt, 'fix: DEMO-001');
  assert.equal(finishWorktree(env, { taskId: 'DEMO-001' }).reason, 'scope');
  const outside = flowStatus(env, { taskId: 'DEMO-001' });
  assert.deepEqual([outside.at, stage(outside, 'gate').state, stage(outside, 'gate').reason, stage(outside, 'gate').evidence.outside_scope, stage(outside, 'gate').owed_by], ['gate', 'waiting_person', 'outside_scope', 1, 'person']);
  assert.equal(stage(outside, 'gate').command, `asdk flow approve DEMO-001 --change ${outside.change_id.slice(0, 12)}`);
  verifyTask(env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'human', sha: outside.head });
  const accepted = flowStatus(env, { taskId: 'DEMO-001' });
  assert.deepEqual([stage(accepted, 'gate').state, stage(accepted, 'gate').evidence.accepted_by_person, stage(accepted, 'gate').evidence.outside_scope], ['passed', true, 1]);
});

test('a task with no worktree, and one that was given up: the flow says what it cannot read', (t) => {
  const sb = createSandbox(t, 'flow-none');
  const repo = sb.join('專案 demo-api');
  setupDemo(sb.env, { target: repo });
  startTask(sb.env, { taskId: 'DEMO-002', cwd: repo, type: 'feature', risk: 'high', title: 'No brief, no worktree' });
  const bare = flowStatus(sb.env, { taskId: 'DEMO-002' });
  assert.deepEqual(states(bare), { brief: 'owed', implementation: 'unknown', report: 'unknown', gate: 'unknown', agent_review: 'unknown', person_review: 'unknown', merge: 'unknown', acceptance: 'unknown' });
  // Nothing that holds a task can be read, so it stands at what is owed: the brief.
  assert.deepEqual([bare.at, bare.worktree, bare.head, stage(bare, 'brief').reason, stage(bare, 'gate').reason], ['brief', 'none', null, 'no_brief', 'worktree_none']);
  const text = runAsdk(sb, ['flow', 'status', 'DEMO-002']).stdout;
  assert.ok(text.includes('no brief on dev (briefs/DEMO-002.json), and none recorded for the task  [wt finish does not wait for this]') && text.includes('the task has no worktree, so there is no commit to read'));

  endTask(sb.env, { taskId: 'DEMO-002', outcome: 'abandoned' });
  const gone = flowStatus(sb.env, { taskId: 'DEMO-002' });
  assert.deepEqual([gone.at, stage(gone, 'acceptance').state, stage(gone, 'acceptance').reason], [null, 'not_required', 'abandoned']);

  assert.equal(runAsdk(sb, ['flow', 'status', 'DEMO-404']).status, 2);
  // A task that has ended has nothing to go on with, and that is not an error.
  const over = runAsdk(sb, ['flow', 'next', 'DEMO-002']);
  assert.deepEqual([over.status, over.stdout.includes('the task has ended: abandoned')], [0, true]);
  assert.equal(runAsdk(sb, ['flow', 'onward', 'DEMO-002']).status, 2);
});

// What flowStatus reads, as flowOf takes it: a medium-risk task in its worktree with everything passed and one review by anyone asked for.
const facts = (over = {}) => ({
  task_id: 'DEMO-001',
  ended: null,
  merged: null,
  worktree: 'there',
  full: true,
  brief: { there: true, problem: null, file: 'briefs/DEMO-001.json', criteria: 2 },
  branch: { head: 'a'.repeat(40), name: 'feature/DEMO-001', commits: 1, files: 1, clean: true, behind: 0, conflict_at: null },
  report: { verdict: 'PASS', status: 'completed', kinds: [], sha: 'a'.repeat(40), same_commit: true, ts: '2030-01-01T00:00:00.000Z' },
  report_untold: 0,
  gate: { name: 'G2', last: { gate: 'G2', result: 'pass', ts: '2030-01-01T00:01:00.000Z' }, failed_before: false, others: [] },
  scope: { outside: 0, accepted: false },
  rule: { gate: 'G2', reviews: { any: 1, agent: 0, human: 0 } },
  reviews: { ok: true, blocked: false, short: { agent: 0, human: 0, any: 0 }, passes: 1, agent: 1, human: 0, last_fail: null },
  reviewer_runs: { done: 1, no_verdict: 0, act_on: 0, proven: 0 },
  last_refusal: null,
  acceptance: null,
  ...over,
});
const of = (over) => {
  const flow = flowOf(facts(over));
  return { at: flow.at, ...Object.fromEntries(flow.stages.map((s) => [s.id, s.reason ? `${s.state} ${s.reason}` : s.state])) };
};

test('the stages judged from facts: what a machine owes, what waits for a person, what the records cannot tell', () => {
  const ready = of();
  assert.deepEqual(ready, { at: 'merge', brief: 'passed', implementation: 'passed', report: 'passed', gate: 'passed', agent_review: 'passed', person_review: 'not_required not_asked', merge: 'owed not_merged', acceptance: 'owed not_merged' });

  // A person names the change they read; where its id cannot be told, the commit, with the command there was.
  const asks = (over) => flowOf(facts({ reviews: { ...facts().reviews, ok: false, short: { agent: 0, human: 1, any: 0 } }, rule: { ...facts().rule, reviews: { any: 0, agent: 0, human: 1 } }, ...over })).stages.find((s) => s.id === 'person_review');
  assert.deepEqual([asks({ change: 'c'.repeat(40) }).state, asks({ change: 'c'.repeat(40) }).command], ['waiting_person', `asdk flow approve DEMO-001 --change ${'c'.repeat(12)}`]);
  assert.ok(asks({ change: null }).command.startsWith('asdk task verify DEMO-001 --check review --result pass --executor human --sha '));

  // A gate that failed and passed when run again on the same commit passed, and is said to have wavered.
  assert.equal(of({ gate: { ...facts().gate, failed_before: true } }).gate, 'passed flaky');
  assert.equal(of({ gate: { name: 'G2', last: null, failed_before: false, others: ['G1'] } }).gate, 'owed no_gate_run');
  assert.equal(of({ gate: { name: null, last: null, failed_before: false, others: [] }, rule: null, reviews: null }).agent_review, 'unknown no_gate_config');

  // What an agent says of itself decides nothing but this: that it could not finish is for a person, and is not a failure.
  assert.deepEqual([of({ report: { ...facts().report, verdict: 'BLOCKED', status: 'blocked' } }).report, of({ report: { ...facts().report, verdict: 'ISSUES', kinds: ['head_sha'] } }).report], ['waiting_person agent_blocked', 'failed report_issues']);
  // A report check that names a commit nobody can compare with this one is not taken for a miss.
  assert.deepEqual([of({ report: null }).report, of({ report: null, report_untold: 1 }).report, of({ report: null, full: false }).report], ['owed no_report', 'unknown change_not_told', 'not_required low_risk']);
  // What nothing waits for does not say where the task stands while something that holds it is open.
  assert.deepEqual([of({ report: null }).at, of({ report: null, gate: { ...facts().gate, last: null } }).at, of({ brief: { ...facts().brief, there: false }, reviews: { ...facts().reviews, blocked: true, last_fail: 'agent' } }).at], ['merge', 'gate', 'agent_review']);
  assert.deepEqual([of({ brief: { ...facts().brief, there: false } }).brief, of({ brief: { ...facts().brief, there: false }, full: false }).brief, of({ brief: { ...facts().brief, problem: 'not valid JSON' } }).brief], ['owed no_brief', 'not_required low_risk', 'failed brief_invalid']);

  // High risk: an agent and a person. A reviewer that ended without a verdict leaves the review owed, not failed.
  const high = { rule: { gate: 'G2', reviews: { any: 0, agent: 1, human: 1 } } };
  const none = { ok: false, blocked: false, short: { agent: 1, human: 1, any: 0 }, passes: 0, agent: 0, human: 0, last_fail: null };
  assert.deepEqual(of({ ...high, reviews: none, reviewer_runs: { done: 0, no_verdict: 1, act_on: 0, proven: 0 } }), { ...ready, at: 'agent_review', agent_review: 'owed reviewer_no_verdict', person_review: 'waiting_person review_owed' });
  // A person passed after the agent's review failed: the agent's review is owed again, the person's is there.
  assert.deepEqual(of({ ...high, reviews: { ...none, short: { agent: 1, human: 0, any: 0 }, passes: 1, human: 1, last_fail: 'agent' } }), { ...ready, at: 'agent_review', agent_review: 'owed reviews_missing', person_review: 'passed' });
  // A person who did not pass the commit sends it back.
  assert.equal(of({ ...high, reviews: { ...none, blocked: true, short: { agent: 0, human: 1, any: 0 }, agent: 1, passes: 1, last_fail: 'human' } }).person_review, 'failed person_refused');

  // A merge from before these were recorded: what the records do not hold is not taken for passed.
  const old = { merged: { at: '2030-01-02T00:00:00.000Z', sha: 'b'.repeat(40), merge_sha: null, scope_checked: null, outside_scope: 0 }, worktree: null, branch: null, brief: null, report: null, gate: { name: null, last: null, failed_before: false, others: [] }, reviews: { ...none, short: { agent: 0, human: 0, any: 1 } } };
  assert.deepEqual(of(old), { at: 'acceptance', brief: 'unknown not_on_record', implementation: 'passed', report: 'missed no_report', gate: 'unknown not_on_record', agent_review: 'unknown records_short', person_review: 'not_required not_asked', merge: 'passed', acceptance: 'waiting_person accept_and_end' });
  // A merge with no brief and a report that disagreed went on without them.
  const loose = of({ ...old, merged: { ...old.merged, scope_checked: false }, report: { ...facts().report, verdict: 'ISSUES', same_commit: false }, gate: facts().gate, reviews: facts().reviews, acceptance: { result: 'fail', ts: '2030-01-03T00:00:00.000Z' } });
  assert.deepEqual([loose.brief, loose.report, loose.gate, loose.agent_review, loose.acceptance], ['missed no_brief', 'missed report_issues', 'passed', 'passed', 'failed acceptance_failed']);
  assert.deepEqual([of({ ...old, ended: { outcome: 'rejected', at: '2030-01-04T00:00:00.000Z' } }).at, of({ ...old, ended: { outcome: 'rejected', at: '2030-01-04T00:00:00.000Z' } }).acceptance], [null, 'failed rejected']);
});
