// One flow for a task, read as checkpoints (R5).
//
// A task goes through the same stages whoever does the work: a brief, a change,
// a report, the gate and the scope, reviews by agents, a review by a person, the
// merge, and the acceptance that ends it. Each stage is judged here by what it
// left in the kit's records and in the repository, never by what an agent says
// of itself. Nothing is stored for it: the answer is worked out again from the
// events and from git every time, so it cannot disagree with them.
//
// This module only reads. `asdk wt finish` is what merges, and it waits for a
// clean branch, the gate, the scope and the reviews. A stage it does not wait
// for is marked (`held: false`): the flow says it is owed, and nothing stops yet.
//
// A report is checked before `wt finish`, and the rebase there gives the change
// another commit. So a report check counts for a commit when that commit carries
// the same change (change-id.mjs), not only when it is the same commit. A review
// that was recorded with the id of its change counts the same way; the gate does
// not, it vouches for one commit.
//
// flowOf judges; flowStatus reads what flowOf is given.

import { existsSync } from 'node:fs';
import { usageError } from '../../core/errors.mjs';
import { headSha, isClean, tryGit } from '../../core/git.mjs';
import { integrationBranch } from '../../core/project.mjs';
import { findProject, loadConfig } from '../../collector/lib/registry.mjs';
import { readWorktreeMarker } from '../../collector/lib/state.mjs';
import { loadTasks, RISKS } from '../../collector/lib/tasks.mjs';
import { taskBrief } from '../../governance/gate/brief.mjs';
import { loadGateConfig } from '../../governance/gate/gate.mjs';
import { humanAccepted, mergeRule, reviewsOf, reviewStatus } from '../../governance/gate/policy.mjs';
import { changedPaths, higherRisk, loadRiskPaths, pathMinimum } from '../../governance/gate/risk.mjs';
import { scopeCheck } from '../../governance/gate/scope.mjs';
import { loadProfiles } from '../../governance/profiles/profiles.mjs';
import { changeId } from './change-id.mjs';

export const STAGES = ['brief', 'implementation', 'report', 'gate', 'agent_review', 'person_review', 'merge', 'acceptance'];

// passed          the records show it
// owed            not there yet, and someone can do it now
// failed          it was tried and did not pass
// waiting_person  only a person can go on from here
// not_required    not asked of this task
// missed          the task went on without it (said of a task that is merged)
// unknown         the records cannot tell
export const STATES = ['passed', 'owed', 'failed', 'waiting_person', 'not_required', 'missed', 'unknown'];

/** From this risk on a task is asked for a brief and for a checked report. Below it they are not required. */
export const FULL_FROM = 'medium';

// What `wt finish` does not merge without.
const HELD = ['implementation', 'gate', 'agent_review', 'person_review', 'merge'];
const OPEN = ['owed', 'failed', 'waiting_person'];

/**
 * The stages of a task, judged from facts.
 *
 * @param {object} f  what flowStatus read; see there
 * @returns {{ stages: Array<{ id: string, state: string, reason: string | null, evidence: object, held: boolean,
 *             owed_by: 'person' | 'implementer' | 'machine' | null, command: string | null }>, at: string | null }}
 *   `at` is where the task stands: the first stage that is owed, failed or waiting among those `wt finish` waits
 *   for, and when none of those is, the first of the others. null when nothing is, or when the task has ended.
 */
export function flowOf(f) {
  const id = f.task_id;
  const stages = [];
  const add = (stage, state, reason = null, evidence = {}, who = null, command = null) => {
    stages.push({ id: stage, state, reason, evidence, held: HELD.includes(stage), owed_by: who, command });
  };
  const head = f.branch?.head ?? null;
  // A person names the change they read; where its id cannot be told, the commit.
  const approve = !head ? null : f.change ? `asdk flow approve ${id} --change ${f.change.slice(0, 12)}` : `asdk task verify ${id} --check review --result pass --executor human --sha ${head}`;
  const finish = `asdk wt finish ${id}`;

  // What ends a task, whichever way it went.
  const acceptance = () => {
    if (f.ended?.outcome === 'accepted') return add('acceptance', 'passed', null, { at: f.ended.at, completed_by: f.ended.completed_by ?? null });
    if (f.ended?.outcome === 'rejected') return add('acceptance', 'failed', 'rejected', { at: f.ended.at });
    if (f.ended) return add('acceptance', 'not_required', f.ended.outcome, { at: f.ended.at });
    if (!f.merged) return add('acceptance', f.worktree === 'there' ? 'owed' : 'unknown', f.worktree === 'there' ? 'not_merged' : `worktree_${f.worktree}`, {}, f.worktree === 'there' ? 'person' : null);
    if (f.acceptance && f.acceptance.result !== 'pass') return add('acceptance', 'failed', 'acceptance_failed', { at: f.acceptance.ts, result: f.acceptance.result }, 'person');
    return add('acceptance', 'waiting_person', 'accept_and_end', f.acceptance ? { checked_at: f.acceptance.ts } : {}, 'person', `asdk flow accept ${id} --completed-by <ai|ai_with_human_fixes|human>`);
  };

  // A report check of the change, the same in a task that is merged and in one that is not.
  const reportEvidence = () => ({ verdict: f.report.verdict, commit: f.report.sha, same_commit: f.report.same_commit, at: f.report.ts, ...(f.report.kinds.length ? { kinds: f.report.kinds } : {}), ...(f.report.status ? { agent_says: f.report.status } : {}) });

  if (f.merged) {
    const m = f.merged;
    if (m.scope_checked === null) add('brief', 'unknown', 'not_on_record');
    else if (m.scope_checked) add('brief', 'passed', null, { read_at_merge: true });
    else if (f.full) add('brief', 'missed', 'no_brief');
    else add('brief', 'not_required', 'low_risk');

    add('implementation', 'passed', null, { commit: m.sha });

    if (f.report?.verdict === 'PASS') add('report', 'passed', null, reportEvidence());
    else if (f.report) add('report', 'missed', f.report.verdict === 'BLOCKED' ? 'agent_blocked' : 'report_issues', reportEvidence());
    else if (f.report_untold > 0) add('report', 'unknown', 'change_not_told', { checks: f.report_untold });
    else if (f.full) add('report', 'missed', 'no_report');
    else add('report', 'not_required', 'low_risk');

    const scope = m.outside_scope > 0 ? { outside_scope: m.outside_scope, accepted_by_person: true } : m.scope_checked === null ? {} : { scope: m.scope_checked ? 'inside' : 'not_checked' };
    if (!f.gate.last) add('gate', 'unknown', 'not_on_record', f.gate.name ? { gate: f.gate.name } : {});
    else if (f.gate.last.result === 'pass') add('gate', 'passed', f.gate.failed_before ? 'flaky' : null, { gate: f.gate.last.gate, at: f.gate.last.ts, ...scope });
    else add('gate', 'missed', 'gate_failed', { gate: f.gate.last.gate, at: f.gate.last.ts, result: f.gate.last.result });

    if (!f.rule || !f.reviews) {
      // No rule for this risk, or no commit on record to count reviews on.
      add('agent_review', f.rule ? 'unknown' : 'not_required', f.rule ? 'not_on_record' : 'no_policy');
      add('person_review', f.rule ? 'unknown' : 'not_required', f.rule ? 'not_on_record' : 'no_policy');
    } else {
      const need = f.rule.reviews;
      const counts = { agent_passes: f.reviews.agent, person_passes: f.reviews.human };
      if (need.agent + need.any === 0) add('agent_review', 'not_required', 'not_asked');
      else if (f.reviews.blocked || f.reviews.short.agent || f.reviews.short.any) add('agent_review', 'unknown', 'records_short', counts);
      else add('agent_review', 'passed', null, counts);
      if (need.human === 0) add('person_review', f.reviews.human > 0 ? 'passed' : 'not_required', f.reviews.human > 0 ? null : 'not_asked', f.reviews.human > 0 ? counts : {});
      else if (f.reviews.blocked || f.reviews.short.human) add('person_review', 'unknown', 'records_short', counts);
      else add('person_review', 'passed', null, counts);
    }

    add('merge', 'passed', null, { merge_commit: m.merge_sha, at: m.at });
    acceptance();
  } else {
    if (f.brief?.problem) add('brief', 'failed', 'brief_invalid', { problem: f.brief.problem }, 'person');
    else if (f.brief?.there && f.brief.from === 'record') add('brief', 'passed', null, { recorded: f.brief.records, criteria: f.brief.criteria });
    else if (f.brief?.there) add('brief', 'passed', null, { file: f.brief.file, criteria: f.brief.criteria });
    else if (f.full) add('brief', 'owed', 'no_brief', { file: f.brief?.file ?? null }, 'person', `asdk flow brief ${id} --file <the brief>`);
    else add('brief', 'not_required', 'low_risk');

    if (f.worktree !== 'there') {
      // The flow reads the commit a task branch is at. Without the worktree there is none to read.
      for (const stage of ['implementation', 'report', 'gate', 'agent_review', 'person_review', 'merge']) add(stage, 'unknown', `worktree_${f.worktree}`);
      acceptance();
    } else {
      const b = f.branch;
      const done = { commit: b.head, commits: b.commits, files: b.files, ...(b.behind > 0 ? { behind: b.behind } : {}) };
      if (b.commits === 0) add('implementation', 'owed', 'no_commits', {}, 'implementer');
      else if (!b.clean) add('implementation', 'owed', 'uncommitted', done, 'implementer');
      else if (b.conflict_at) add('implementation', 'failed', 'conflict', { ...done, at: b.conflict_at }, 'implementer');
      else add('implementation', 'passed', null, done);

      const check = `asdk agent-report check ${id} --file <the agent's reply>`;
      if (b.commits === 0) add('report', f.full ? 'owed' : 'not_required', f.full ? 'no_report' : 'low_risk', {}, f.full ? 'implementer' : null);
      else if (f.report?.verdict === 'PASS') add('report', 'passed', null, reportEvidence());
      else if (f.report?.verdict === 'BLOCKED') add('report', 'waiting_person', 'agent_blocked', reportEvidence(), 'person');
      else if (f.report) add('report', 'failed', 'report_issues', reportEvidence(), 'implementer', check);
      else if (f.report_untold > 0) add('report', 'unknown', 'change_not_told', { checks: f.report_untold });
      else if (f.full) add('report', 'owed', 'no_report', {}, 'implementer', check);
      else add('report', 'not_required', 'low_risk');

      const gate = { gate: f.gate.name, ...(f.gate.others.length ? { passed_other_gates: f.gate.others } : {}), ...(b.behind > 0 ? { behind: b.behind } : {}) };
      if (!f.gate.name) add('gate', 'unknown', 'no_gate_config');
      else if (b.commits === 0) add('gate', 'owed', 'no_commits', gate);
      else if (!f.gate.last) add('gate', 'owed', 'no_gate_run', gate, 'machine', finish);
      else if (f.gate.last.result !== 'pass') add('gate', 'failed', 'gate_failed', { ...gate, at: f.gate.last.ts, result: f.gate.last.result }, 'implementer');
      else if (f.scope && f.scope.outside > 0 && !f.scope.accepted) add('gate', 'waiting_person', 'outside_scope', { ...gate, at: f.gate.last.ts, outside_scope: f.scope.outside }, 'person', approve);
      else {
        const scope = !f.scope ? { scope: 'not_checked' } : f.scope.outside > 0 ? { outside_scope: f.scope.outside, accepted_by_person: true } : { scope: 'inside' };
        add('gate', 'passed', f.gate.failed_before ? 'flaky' : null, { ...gate, at: f.gate.last.ts, ...scope });
      }

      if (!f.rule) {
        add('agent_review', f.gate.name ? 'not_required' : 'unknown', f.gate.name ? 'no_policy' : 'no_gate_config');
        add('person_review', f.gate.name ? 'not_required' : 'unknown', f.gate.name ? 'no_policy' : 'no_gate_config');
      } else {
        const need = f.rule.reviews;
        const r = f.reviews;
        const counts = { agent_passes: r.agent, person_passes: r.human };
        const runs = f.reviewer_runs.done + f.reviewer_runs.no_verdict > 0 ? { reviewer_runs: f.reviewer_runs } : {};
        const review = `asdk review run --task ${id}`;
        // A failed review stands until a person passes the commit after it, whatever the counts are.
        if (r.blocked && r.last_fail === 'agent') add('agent_review', 'failed', 'review_failed', { ...counts, ...runs }, 'person', `asdk review page --task ${id}`);
        else if (r.short.agent > 0 || r.short.any > 0) add('agent_review', 'owed', f.reviewer_runs.no_verdict > 0 ? 'reviewer_no_verdict' : 'reviews_missing', { ...counts, short: { agent: r.short.agent, agent_or_person: r.short.any }, ...runs }, 'machine', review);
        else if (need.agent + need.any === 0) add('agent_review', r.agent > 0 ? 'passed' : 'not_required', r.agent > 0 ? null : 'not_asked', r.agent > 0 ? counts : {});
        else add('agent_review', 'passed', null, { ...counts, ...runs });

        if (r.blocked && r.last_fail === 'human') add('person_review', 'failed', 'person_refused', { ...counts, ...(r.said ? { said: r.said } : {}) }, 'implementer');
        else if (r.short.human > 0) add('person_review', 'waiting_person', 'review_owed', { ...counts, short: r.short.human }, 'person', approve);
        else if (r.blocked) add('person_review', 'waiting_person', 'failed_review_stands', counts, 'person', approve);
        else if (need.human === 0) add('person_review', r.human > 0 ? 'passed' : 'not_required', r.human > 0 ? null : 'not_asked', r.human > 0 ? counts : {});
        else add('person_review', 'passed', null, counts);
      }

      add('merge', 'owed', f.last_refusal ? `refused_${f.last_refusal.reason}` : 'not_merged', f.last_refusal ? { at: f.last_refusal.ts } : {}, 'machine', finish);
      acceptance();
    }
  }

  // A stage nothing waits for is owed without holding the task up: where the task stands is what does hold it.
  const open = stages.filter((s) => OPEN.includes(s.state));
  const at = f.ended ? null : ((open.find((s) => s.held) ?? open[0])?.id ?? null);
  return { stages, at };
}

/**
 * Where a task stands in its flow, read from the kit's records and from the repository.
 * Nothing is run and nothing is written.
 *
 * @returns {{ task_id: string, title: string | null, project: string, integration: string, branch: string | null, head: string | null,
 *             risk: { declared: string, effective: string }, merged: boolean, ended: object | null, worktree: 'there' | 'none' | 'gone' | null,
 *             at: string | null, stages: object[] }}
 */
export function flowStatus(env, { taskId }) {
  const task = loadTasks(env).get(taskId);
  if (!task) throw usageError(`task ${taskId} has not been started`);
  const project = findProject(loadConfig(env), task.project_id);
  if (!project) throw usageError(`project ${task.project_id} is not registered`);
  const root = project.root;
  const integration = integrationBranch(root, project);
  const baseRef = tryGit(['rev-parse', '--verify', '-q', `refs/heads/${integration}`], { cwd: root, env });
  if (!baseRef.ok) throw usageError(`the integration branch "${integration}" does not exist in ${root}`);
  const base = baseRef.stdout.trim();
  const marker = readWorktreeMarker(env, project.id, taskId);
  const verifications = task.verifications;
  const count = (range, cwd) => Number(tryGit(['rev-list', '--count', range], { cwd, env }).stdout || 0);

  // The rules are the main checkout's, as for wt finish. A project without gates has no rule to read.
  let gates = null;
  try {
    gates = loadGateConfig(root);
  } catch {
    // said in the stages: there is no gate to name
  }
  const ruleFor = (risk) => {
    if (!gates) return null;
    const profile = task.profile ? loadProfiles(root).profiles[task.profile] : undefined;
    return mergeRule(gates, risk, profile?.verifiers[risk]);
  };

  const mergedSha = task.merged_sha ?? marker?.merged?.head_sha ?? null;
  const isMerged = Boolean(task.merged_at || marker?.merged);
  const facts = {
    task_id: taskId,
    ended: task.status === 'ended' ? { outcome: task.outcome, at: task.ended_at, completed_by: task.completed_by } : null,
    merged: null,
    worktree: null,
    brief: null,
    branch: null,
    report: null,
    report_untold: 0,
    gate: { name: null, last: null, failed_before: false, others: [] },
    scope: null,
    rule: null,
    reviews: null,
    reviewer_runs: { done: 0, no_verdict: 0, act_on: 0, proven: 0 },
    last_refusal: null,
    acceptance: verifications.filter((v) => v.check === 'acceptance').at(-1) ?? null,
  };
  let effective = task.risk;
  let sha = null; // the commit the stages are judged on
  let sameChange = () => null; // whether another commit carries the change of `sha`; null when it cannot be told
  let headChange = null; // the id of the change `sha` carries, in a task that is not merged
  let change = null; // the same, merged or not: what reviews recorded with the id of their change are counted by
  let gateFails = 0; // times the gate asked for did not pass on `sha`

  if (isMerged) {
    const by = task.merged_by ?? { merge_sha: marker?.merged?.merge_sha ?? null, gate: null, risk: null, scope_checked: null, outside_scope: null };
    const mergeSha = by.merge_sha ?? marker?.merged?.merge_sha ?? null;
    sha = mergedSha;
    effective = by.risk ?? task.risk;
    facts.merged = { at: task.merged_at ?? null, sha, merge_sha: mergeSha, scope_checked: by.scope_checked, outside_scope: by.outside_scope ?? 0 };
    facts.gate.name = by.gate ?? ruleFor(effective)?.gate ?? null;
    // The integration branch as the merge found it is the merge commit's first parent.
    const before = mergeSha ? `${mergeSha}^1` : null;
    change = task.merged_change ?? (before ? changeId(root, env, { base: before, head: sha }) : null);
    sameChange = (other) => (change && before ? ((id) => (id === null ? null : id === change))(changeId(root, env, { base: before, head: other })) : null);
  } else {
    let brief = null;
    facts.brief = { there: false, problem: null, file: `briefs/${taskId}.json`, criteria: 0, from: null };
    try {
      // The integration branch's brief, and without one the brief recorded for the task.
      brief = taskBrief(env, { repo: root, ref: base, task });
      if (brief) Object.assign(facts.brief, { there: true, criteria: brief.brief.acceptance_criteria.length, from: brief.from, ...(brief.from === 'record' ? { records: brief.records } : {}) });
    } catch (err) {
      facts.brief.problem = err.message;
    }
    facts.worktree = !marker ? 'none' : existsSync(marker.path) ? 'there' : 'gone';
    if (facts.worktree === 'there') {
      const wt = marker.path;
      sha = headSha(wt, env);
      const commits = count(`${base}..${sha}`, wt);
      const changed = commits > 0 ? changedPaths(wt, env, { base, head: sha }) : [];
      effective = higherRisk(task.risk, pathMinimum(loadRiskPaths(root), changed).risk);
      const lastRefusal = task.refusals.at(-1) ?? null;
      facts.branch = {
        head: sha,
        name: marker.branch,
        commits,
        files: changed.length,
        clean: isClean(wt, env),
        behind: count(`${sha}..${base}`, wt),
        // A conflict is still there while the branch is where it was when the rebase stopped.
        conflict_at: lastRefusal?.reason === 'conflict' && lastRefusal.sha === sha ? lastRefusal.ts : null,
      };
      facts.last_refusal = lastRefusal && lastRefusal.sha === sha ? { reason: lastRefusal.reason, ts: lastRefusal.ts } : null;
      facts.gate.name = gates ? (ruleFor(effective)?.gate ?? 'G1') : null;
      change = commits > 0 ? changeId(wt, env, { base, head: sha }) : null;
      headChange = change;
      if (brief && commits > 0) facts.scope = { outside: scopeCheck(brief.brief, changed).outside.length, accepted: humanAccepted(verifications, sha, change) };
      sameChange = (other) => (change ? ((id) => (id === null ? null : id === change))(changeId(wt, env, { base, head: other })) : null);
    }
  }
  facts.full = RISKS.indexOf(effective) >= RISKS.indexOf(FULL_FROM);
  facts.change = headChange;
  // A reviewer run of this commit, or of the change it carries.
  const ofChange = (run) => run.sha === sha || (Boolean(change) && run.change_id === change);
  facts.rule = ruleFor(effective);

  if (sha) {
    // The latest report check of this change, whichever commit carried it then.
    const told = new Map([[sha, true]]);
    for (const check of task.report_checks) {
      if (!check.sha) continue;
      if (!told.has(check.sha)) told.set(check.sha, sameChange(check.sha));
      const same = told.get(check.sha);
      if (same) facts.report = { verdict: check.verdict, status: check.status, kinds: check.kinds, sha: check.sha, same_commit: check.sha === sha, ts: check.ts };
    }
    facts.report_untold = [...told.values()].filter((same) => same === null).length;

    const runs = task.gate_runs.filter((run) => run.sha === sha);
    const named = facts.gate.name ? runs.filter((run) => run.gate === facts.gate.name) : runs;
    facts.gate.last = named.at(-1) ?? null;
    gateFails = named.filter((run) => run.result !== 'pass').length;
    facts.gate.failed_before = named.length > 1 && named.at(-1).result === 'pass' && named.slice(0, -1).some((run) => run.result !== 'pass');
    facts.gate.others = [...new Set(runs.filter((run) => run.gate !== facts.gate.name && run.result === 'pass').map((run) => run.gate))].sort();

    if (facts.rule) {
      const onCommit = reviewsOf(verifications, sha, change);
      const passes = (executor) => onCommit.filter((v) => v.result === 'pass' && v.executor === executor).length;
      const lastFail = onCommit.findLast((v) => v.result !== 'pass') ?? null;
      facts.reviews = { ...reviewStatus(verifications, sha, facts.rule.reviews, change), agent: passes('agent'), human: passes('human'), last_fail: lastFail?.executor ?? null, said: lastFail?.reason ?? null };
    }
    for (const run of task.review_runs.filter(ofChange)) {
      if (run.status !== 'done') facts.reviewer_runs.no_verdict++;
      else {
        facts.reviewer_runs.done++;
        facts.reviewer_runs.act_on += run.act_on ?? 0;
        facts.reviewer_runs.proven += run.proven ?? 0;
      }
    }
  }

  return {
    task_id: taskId,
    title: task.title ?? null,
    project: project.id,
    integration,
    branch: facts.branch?.name ?? marker?.branch ?? task.branch ?? null,
    head: sha,
    risk: { declared: task.risk, effective },
    merged: isMerged,
    ended: facts.ended,
    worktree: facts.worktree,
    // What `asdk flow next` decides by.
    change_id: headChange,
    counts: {
      gate_fails: gateFails,
      reviewer_runs: task.review_runs.length,
      last_review: sha ? (task.review_runs.filter(ofChange).map((r) => ({ status: r.status, decision: r.decision ?? null, proven: r.proven ?? 0, dir: r.dir ?? null })).at(-1) ?? null) : null,
      sent_back: task.sent_back.map((b) => ({ reason: b.reason, change: b.change, at: b.ts })),
    },
    ...flowOf(facts),
  };
}
