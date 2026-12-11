// asdk flow status <ID> [--json]
// asdk flow next <ID> [--implement] [--claude <path>] [--json]
// asdk flow brief <ID> --file <path>
// asdk flow approve <ID> --change <id> [--claude <path>] [--json]
// asdk flow refuse <ID> --change <id> --reason <text> [--json]
// asdk flow accept <ID> --completed-by <ai|ai_with_human_fixes|human> [--json]
//
// status: where a task stands in its flow: every stage, whether it passed, and by
// what the kit knows that. Reads only; exit 0 whatever the stages say.
//
// next: goes on as far as a machine can and says why it stopped. Exit 0 when the
// change is merged (or the task has ended), 1 when the change is not ready or goes
// back to whoever implements, 3 when it waits for a person. With --implement it
// starts an implementer where the change goes back, and goes on with what that
// one made; where it does not start one, it says why and waits for a person.
//
// brief: records a brief for a task in the kit's data, for a task whose brief is
// not on the integration branch.
//
// approve, refuse, accept: what a person decides. approve records a passing
// review of the change the person names and goes on as `next` does, with its exit
// codes. refuse records one that did not pass, with the reason: exit 1, the
// change goes back. accept records the acceptance of a merged task and ends it:
// exit 0. A change that is no longer the one named is refused, and nothing is
// recorded.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse, requireOption } from '../../core/cli.mjs';
import { usageError } from '../../core/errors.mjs';
import { findClaude } from '../../adapters/claude-code/sterile.mjs';
import { recordBrief } from '../../governance/gate/brief.mjs';
import { flowStatus } from '../lib/flow.mjs';
import { flowNext } from '../lib/flow-next.mjs';
import { flowAccept, reviewByPerson } from '../lib/flow-person.mjs';

const STATUS = 'asdk flow status <ID> [--json]';
const NEXT = 'asdk flow next <ID> [--implement] [--claude <path>] [--json]';
const BRIEF = 'asdk flow brief <ID> --file <path>';
const APPROVE = 'asdk flow approve <ID> --change <id> [--claude <path>] [--json]';
const REFUSE = 'asdk flow refuse <ID> --change <id> --reason <text> [--json]';
const ACCEPT = 'asdk flow accept <ID> --completed-by <ai|ai_with_human_fixes|human> [--json]';
const USAGE = `${STATUS} | ${NEXT} | ${BRIEF} | ${APPROVE} | ${REFUSE} | ${ACCEPT}`;

/** Exit codes of `flow next`: waiting for a person is neither done nor a failure. */
export const EXIT = { merged: 0, ended: 0, implementer: 1, person: 3 };

const LABEL = {
  brief: 'brief',
  implementation: 'implementation',
  report: 'report check',
  gate: 'gate and scope',
  agent_review: 'agent review',
  person_review: 'person review',
  merge: 'merge',
  acceptance: 'acceptance',
};

const STATE = {
  passed: 'passed',
  owed: 'owed',
  failed: 'failed',
  waiting_person: 'waits for a person',
  not_required: 'not required',
  missed: 'missed',
  unknown: 'not known',
};

// Stages the flow asks for and `wt finish` does not wait for.
const LOOSE = ['brief', 'report'];

const WHO = { person: 'a person', implementer: 'whoever implements', machine: 'the kit' };

const short = (sha) => (sha ? String(sha).slice(0, 12) : '?');
const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const reviewsOf = (e) => `${n(e.agent_passes ?? 0, 'pass', 'passes')} by an agent, ${e.person_passes ?? 0} by a person`;

/** Why a stage is in a state that is not "passed", in a sentence. */
function because(stage, flow) {
  const e = stage.evidence;
  const merged = stage.state === 'missed';
  switch (stage.reason) {
    case 'low_risk':
      return 'not asked of a low-risk task';
    case 'no_brief':
      return merged ? 'merged with no brief' : `no brief on ${flow.integration} (${e.file}), and none recorded for the task`;
    case 'brief_invalid':
      return e.problem;
    case 'not_on_record':
      return 'the records of this merge do not say';
    case 'no_commits':
      return 'the branch has no commit yet';
    case 'uncommitted':
      return 'the worktree has uncommitted changes';
    case 'conflict':
      return `the rebase onto ${flow.integration} hit conflicts, and the branch has not changed since`;
    case 'no_report':
      return merged ? 'merged with no checked report of the change' : 'no report of this change was checked';
    case 'report_issues':
      return `the report disagrees with the commit${e.kinds ? ` (${e.kinds.join(', ')})` : ''}`;
    case 'agent_blocked':
      return `the agent says it could not finish${e.agent_says ? ` (${e.agent_says})` : ''}`;
    case 'change_not_told':
      return `${n(e.checks, 'report check')} on record ${e.checks === 1 ? 'names' : 'name'} a commit that cannot be compared with this one`;
    case 'no_gate_config':
      return 'the project has no gate configuration';
    case 'no_gate_run':
      return `gate ${e.gate} has not run on this commit${e.passed_other_gates ? ` (${e.passed_other_gates.join(', ')} passed)` : ''}`;
    case 'gate_failed':
      return `gate ${e.gate} ${e.result === 'error' ? 'ended in an error' : 'failed'} on this commit`;
    case 'outside_scope':
      return `${n(e.outside_scope, 'changed file')} outside the scope of the brief: a person accepts the commit, or the change is cut back`;
    case 'no_policy':
      return 'the project has no merge policy for this risk';
    case 'not_asked':
      return 'the merge policy asks for none at this risk';
    case 'review_failed':
      return `a review by an agent did not pass${e.reviewer_runs ? ` (${n(e.reviewer_runs.proven, 'finding')} proven)` : ''}`;
    case 'reviewer_no_verdict':
    case 'reviews_missing': {
      const owed = [e.short.agent ? `${e.short.agent} by an agent` : null, e.short.agent_or_person ? `${e.short.agent_or_person} by an agent or a person` : null].filter(Boolean).join(', ');
      return `${stage.reason === 'reviewer_no_verdict' ? `${n(e.reviewer_runs.no_verdict, 'reviewer run')} ended without a verdict; ` : ''}still owed: ${owed}`;
    }
    case 'records_short':
      return `the records hold ${reviewsOf(e)} of the merged commit, fewer than the policy asks for now`;
    case 'person_refused':
      return `a person reviewed this change and did not pass it${e.said ? `: ${e.said}` : ''}`;
    case 'review_owed':
      return `${n(e.short, 'review')} by a person owed`;
    case 'failed_review_stands':
      return 'a failed review stands until a person passes this change';
    case 'not_merged':
      return 'not merged yet';
    case 'refused_gate':
    case 'refused_scope':
    case 'refused_reviews':
    case 'refused_conflict':
      return `not merged yet; wt finish last stopped for: ${stage.reason.slice(8)}`;
    case 'accept_and_end':
      return 'merged; a person accepts the result and ends the task';
    case 'acceptance_failed':
      return 'the acceptance check did not pass';
    case 'rejected':
    case 'abandoned':
    case 'deferred':
      return `the task ended: ${stage.reason}`;
    case 'worktree_none':
      return 'the task has no worktree, so there is no commit to read';
    case 'worktree_gone':
      return 'the worktree folder is no longer there';
    default:
      return stage.reason ?? '';
  }
}

/** By what a stage passed. */
function passedBy(stage, flow) {
  const e = stage.evidence;
  switch (stage.id) {
    case 'brief':
      if (e.read_at_merge) return 'read at the merge';
      return `${e.recorded ? `recorded for the task${e.recorded > 1 ? ` (${e.recorded} times, the last one counts)` : ''}` : e.file}, ${n(e.criteria, 'acceptance criterion', 'acceptance criteria')}`;
    case 'implementation':
      return e.commits === undefined ? `commit ${short(e.commit)}` : `${n(e.commits, 'commit')}, ${n(e.files, 'file')}, at ${short(e.commit)}${e.behind ? `; ${n(e.behind, 'commit')} behind ${flow.integration}` : ''}`;
    case 'report':
      return `PASS, checked ${e.same_commit ? 'on this commit' : `on ${short(e.commit)}, which carries the same change`}`;
    case 'gate': {
      const scope = e.accepted_by_person ? `${n(e.outside_scope, 'file')} outside scope, accepted by a person` : e.scope === 'inside' ? 'every file inside the scope' : e.scope === 'not_checked' ? 'no brief, so no scope was checked' : null;
      const again = e.behind ? `${n(e.behind, 'commit')} behind ${flow.integration}: wt finish rebases and runs it again` : null;
      return [`${e.gate} passed`, stage.reason === 'flaky' ? 'after failing on the same commit' : null, scope, again].filter(Boolean).join('; ');
    }
    case 'agent_review':
    case 'person_review':
      return reviewsOf(e);
    case 'merge':
      return `merge commit ${short(e.merge_commit)}`;
    case 'acceptance':
      return `accepted${e.completed_by ? `, completed by ${e.completed_by}` : ''}`;
    default:
      return '';
  }
}

/** The task and its stages, one line each. */
export function renderStages(flow) {
  const lines = [];
  lines.push([flow.task_id, flow.project, flow.title].filter(Boolean).join('  '));
  const risk = flow.risk.effective === flow.risk.declared ? `risk ${flow.risk.declared}` : `risk ${flow.risk.declared}, ${flow.risk.effective} by the files it changes`;
  const where = flow.merged ? `merged into ${flow.integration}` : flow.head ? `branch ${flow.branch} at ${short(flow.head)}, integrates into ${flow.integration}` : `integrates into ${flow.integration}`;
  lines.push(`${risk}; ${where}`);
  lines.push('');
  const width = Math.max(...Object.values(LABEL).map((label) => label.length));
  const stateWidth = Math.max(...Object.values(STATE).map((state) => state.length));
  flow.stages.forEach((stage, i) => {
    const open = ['owed', 'failed', 'waiting_person'].includes(stage.state);
    const text = stage.state === 'passed' ? passedBy(stage, flow) : because(stage, flow);
    const loose = open && LOOSE.includes(stage.id) ? '  [wt finish does not wait for this]' : '';
    lines.push(`${stage.id === flow.at ? '>' : ' '} ${i + 1} ${LABEL[stage.id].padEnd(width)}  ${STATE[stage.state].padEnd(stateWidth)}  ${text}${loose}`.trimEnd());
  });
  return lines;
}

export function renderFlow(flow) {
  const lines = renderStages(flow);
  lines.push('');
  const at = flow.stages.find((stage) => stage.id === flow.at);
  if (flow.ended) lines.push(`the task has ended: ${flow.ended.outcome}`);
  else if (!at) lines.push('nothing is owed that the records can tell');
  else {
    lines.push(`stands at: ${LABEL[at.id]}${at.owed_by ? `, which ${WHO[at.owed_by]} can go on with` : ''}`);
    if (at.command) lines.push(`  ${at.command}`);
    const also = flow.stages.filter((stage) => stage.id !== at.id && LOOSE.includes(stage.id) && ['owed', 'failed', 'waiting_person'].includes(stage.state));
    if (also.length) lines.push(`also owed, and nothing waits for it yet: ${also.map((stage) => LABEL[stage.id]).join(', ')}`);
  }
  return lines;
}

const DID = { finish: 'ran wt finish', review: 'ran reviewer agents', implement: 'started an implementer' };

// Why an implementer the kit started is not started again for the same thing.
const NO_PROGRESS = {
  first: 'the implementer ended and the branch has no commit',
  report_missing: 'the implementer ended and gave no report that could be checked',
  report: 'the implementer was told what its report got wrong, and the report still disagrees with the commit',
  gate: 'the implementer was told of the gate that failed, and the commit has not changed',
  finding: 'the implementer was told of the finding, and the commit has not changed',
  person: 'the implementer was told what the person said, and the commit has not changed',
  conflict: 'the implementer was told of the conflicts, and the branch has not changed',
};

/** Why `flow next` stopped, for a person. */
export function renderStop(result) {
  const { stop, flow } = result;
  const at = flow.stages.find((stage) => stage.id === stop.stage);
  const lines = [];
  // What the stage itself says, but for the stops that are a decision of the flow.
  const why = () => {
    switch (stop.reason) {
      case 'gate':
        return `gate ${at.evidence.gate} failed twice on this commit`;
      case 'finding':
        return 'a reviewer agent proved a finding that has to be acted on';
      case 'sent_back_before':
        return `${stop.would_send_back === 'gate' ? 'the gate failed twice on this commit' : 'a reviewer agent proved a finding'}, and the flow has sent a change of this task back before: a person decides`;
      case 'review_not_proven':
        return 'a reviewer agent did not pass the commit and proved no finding: a person reads it and decides';
      case 'review_limit':
        return `the task has had ${n(stop.reviewer_runs, 'reviewer run')}, and the limit is ${stop.limit} (max_runs_per_task in .asdk/review.json)`;
      case 'reviewer_no_verdict':
        return 'the last reviewer run ended without a verdict; it is not started again by itself (asdk review run starts one)';
      case 'implementer_no_progress':
        return `${NO_PROGRESS[stop.implementer.why]}: it is not started again for this by itself`;
      case 'implementer_no_report':
        return `the implementer ended and its reply held no report${stop.implementer.committed ? '' : ', and it made no commit'}: a person reads what it said`;
      case 'implement_limit':
        return `the kit has started ${n(stop.implementer.runs, 'implementer')} for this task, and the limit is ${stop.implementer.limit} (max_runs_per_task in .asdk/implement.json)`;
      case 'no_brief_to_implement':
        return 'the task has no brief, and an implementer is started from one (asdk flow brief records one)';
      case 'quota':
        return `the ${stop.implementer.window} window of the quota is ${stop.implementer.used_pct}% used, and no implementer is started from ${stop.implementer.limit}% on`;
      case 'implementer_timeout':
        return `the implementer did not end within ${n(stop.implementer.minutes, 'minute')}; what it left is in the worktree`;
      case 'implementer_failed':
        return `the implementer session gave no reply: ${stop.implementer.problem}`;
      case 'permission_needed':
        return `the implementer was refused ${n(stop.implementer.denied.length, 'action')} and the task is not ready. This is not a failure: a person allows what it needs (allowed_tools in .asdk/implement.json), or does it`;
      default:
        return at ? because(at, flow) : stop.reason;
    }
  };
  if (stop.kind === 'merged') lines.push(`merged into ${flow.integration}. A person accepts the result and ends the task:`);
  else if (stop.kind === 'ended') lines.push(`the task has ended: ${stop.reason}`);
  else if (stop.kind === 'person') lines.push(`waits for a person at ${LABEL[stop.stage]}: ${why()}`);
  else if (stop.sent_back) lines.push(`sent back to whoever implements${stop.already ? ' (as before: the change has not changed since)' : ''}: ${why()}`);
  else if (stop.reason === 'person_refused') lines.push(`back to whoever implements: ${why()}`);
  else lines.push(`not ready at ${LABEL[stop.stage]}: ${why()}`);
  if (stop.command && !['gate', 'finding'].includes(stop.reason)) lines.push(`  ${stop.command}`);
  for (const refused of (stop.implementer?.denied ?? []).slice(0, 5)) lines.push(`  refused: ${refused}`);
  if ((stop.implementer?.denied ?? []).length > 5) lines.push(`  and ${stop.implementer.denied.length - 5} more`);
  if (stop.implementer?.dir) lines.push(`  what the session was told and what it printed: ${stop.implementer.dir}`);
  for (const note of stop.notes ?? []) lines.push(`  what the reviewer found: ${note}`);
  if (stop.page) lines.push(`  a page for the reviewer: ${stop.page}`);
  return lines;
}

/** What `flow next` did and why it stopped, as text. */
function printNext(result, out) {
  for (const step of result.steps) out(`${DID[step.did]}: ${step.result}`);
  if (result.steps.length) out('');
  // The mark is where this command stopped: it waits for the brief and the report, which wt finish does not.
  for (const line of renderStages({ ...result.flow, at: result.stop.stage ?? result.flow.at })) out(line);
  out('');
  for (const line of renderStop(result)) out(line);
}

export async function runFlow(argv, { env, cwd, out }) {
  const [sub, ...rest] = argv;
  if (sub === 'status') {
    const { values, positionals } = parse(rest, { json: { type: 'boolean' } }, { positionals: 1, usage: STATUS });
    if (positionals.length !== 1) throw usageError(`usage: ${STATUS}`);
    const flow = flowStatus(env, { taskId: positionals[0] });
    if (values.json) out(JSON.stringify(flow));
    else for (const line of renderFlow(flow)) out(line);
    return 0;
  }
  if (sub === 'next') {
    const { values, positionals } = parse(rest, { claude: { type: 'string' }, implement: { type: 'boolean' }, json: { type: 'boolean' } }, { positionals: 1, usage: NEXT });
    if (positionals.length !== 1) throw usageError(`usage: ${NEXT}`);
    // The implementer is started as Claude Code is, or as AGENTIC_IMPLEMENTER says (the tests use a scripted stand-in for each).
    const result = flowNext(env, { taskId: positionals[0], claude: findClaude(env, values.claude), implement: values.implement === true, implementer: findClaude(env, values.claude ?? env.AGENTIC_IMPLEMENTER) });
    if (values.json) out(JSON.stringify(result));
    else printNext(result, out);
    return EXIT[result.stop.kind];
  }
  if (sub === 'approve') {
    const { values, positionals } = parse(rest, { change: { type: 'string' }, claude: { type: 'string' }, json: { type: 'boolean' } }, { positionals: 1, usage: APPROVE });
    if (positionals.length !== 1) throw usageError(`usage: ${APPROVE}`);
    const [taskId] = positionals;
    const review = reviewByPerson(env, { taskId, change: requireOption(values, 'change', APPROVE), result: 'pass' });
    // Said before the flow goes on: what follows may stop for a reason of its own, and the review is on record by then.
    if (!values.json) {
      if (review.recorded) out(`recorded: a person passed change ${short(review.change)} of ${taskId}, at commit ${short(review.head)}`);
      else if (review.why === 'already') out(`a person's pass of change ${short(review.change)} is on record, and no review failed after it: nothing was recorded`);
      if (review.recorded || review.why === 'already') out('');
    }
    const result = flowNext(env, { taskId, claude: findClaude(env, values.claude) });
    if (values.json) out(JSON.stringify({ review: { recorded: review.recorded, why: review.why, change: review.change, head: review.head }, ...result }));
    else printNext(result, out);
    return EXIT[result.stop.kind];
  }
  if (sub === 'refuse') {
    const { values, positionals } = parse(rest, { change: { type: 'string' }, reason: { type: 'string' }, json: { type: 'boolean' } }, { positionals: 1, usage: REFUSE });
    if (positionals.length !== 1) throw usageError(`usage: ${REFUSE}`);
    const [taskId] = positionals;
    const reason = requireOption(values, 'reason', REFUSE);
    const review = reviewByPerson(env, { taskId, change: requireOption(values, 'change', REFUSE), result: 'fail', reason });
    if (values.json) out(JSON.stringify({ review: { recorded: review.recorded, why: review.why, change: review.change, head: review.head }, flow: review.flow }));
    else if (review.why === 'ended') out(`task ${taskId} has ended (${review.flow.ended.outcome}): nothing was recorded`);
    else if (review.why === 'merged') out(`the change of ${taskId} is merged already: nothing was recorded. What was merged is refused by ending the task: asdk task end ${taskId} --outcome rejected`);
    else {
      for (const line of renderStages({ ...review.flow, at: 'person_review' })) out(line);
      out('');
      if (review.recorded) out(`recorded: a person did not pass change ${short(review.change)} of ${taskId}. It goes back to whoever implements: ${reason}`);
      else out(`a person's refusal of change ${short(review.change)} is on record already: nothing was recorded, and the reason on record stands`);
    }
    return EXIT.implementer;
  }
  if (sub === 'accept') {
    const { values, positionals } = parse(rest, { 'completed-by': { type: 'string' }, json: { type: 'boolean' } }, { positionals: 1, usage: ACCEPT });
    if (positionals.length !== 1) throw usageError(`usage: ${ACCEPT}`);
    const [taskId] = positionals;
    const result = flowAccept(env, { taskId, completedBy: requireOption(values, 'completed-by', ACCEPT) });
    if (values.json) out(JSON.stringify(result));
    else {
      for (const line of renderStages(result.flow)) out(line);
      out('');
      if (result.ended) out(`accepted: ${taskId} has ended, completed by ${result.flow.ended.completed_by}`);
      else out(`task ${taskId} had ended before (${result.already}): nothing was recorded`);
      if (result.without.length) out(`on record for it: ${result.without.map((stage) => `${LABEL[stage.id]} (${stage.state === 'missed' ? because(stage, result.flow) : 'the records cannot tell'})`).join('; ')}`);
    }
    return result.ended || result.already === 'accepted' ? 0 : 1;
  }
  if (sub === 'brief') {
    const { values, positionals } = parse(rest, { file: { type: 'string' } }, { positionals: 1, usage: BRIEF });
    if (positionals.length !== 1) throw usageError(`usage: ${BRIEF}`);
    const file = path.resolve(cwd, requireOption(values, 'file', BRIEF));
    if (!existsSync(file)) throw usageError(`${values.file} does not exist`);
    const recorded = recordBrief(env, { taskId: positionals[0], text: readFileSync(file, 'utf8') });
    out(`recorded the brief of ${positionals[0]}: ${n(recorded.brief.acceptance_criteria.length, 'acceptance criterion', 'acceptance criteria')}, ${n(recorded.brief.scope.allowed_paths.length, 'allowed path')} (${recorded.sha256.slice(0, 12)})`);
    if (recorded.records > 1) out(`this is record ${recorded.records} for the task; the last one counts, and every record is in the events`);
    out('The brief of the integration branch comes first when it has one.');
    return 0;
  }
  throw usageError(`usage: ${USAGE}`);
}
