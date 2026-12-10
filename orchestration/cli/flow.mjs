// asdk flow status <ID> [--json]
//
// Where a task stands in its flow: every stage, whether it passed, and by what
// the kit knows that. Reads only; exit 0 whatever the stages say.

import { parse } from '../../core/cli.mjs';
import { usageError } from '../../core/errors.mjs';
import { flowStatus } from '../lib/flow.mjs';

const USAGE = 'asdk flow status <ID> [--json]';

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
      return merged ? 'merged with no brief on the integration branch' : `no brief on ${flow.integration} (${e.file})`;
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
      return 'a person reviewed this commit and did not pass it';
    case 'review_owed':
      return `${n(e.short, 'review')} by a person owed`;
    case 'failed_review_stands':
      return 'a failed review stands until a person passes this commit';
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
      return e.read_at_merge ? 'read from the integration branch at the merge' : `${e.file}, ${n(e.criteria, 'acceptance criterion', 'acceptance criteria')}`;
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

export function renderFlow(flow) {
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

export async function runFlow(argv, { env, out }) {
  const [sub, ...rest] = argv;
  if (sub !== 'status') throw usageError(`usage: ${USAGE}`);
  const { values, positionals } = parse(rest, { json: { type: 'boolean' } }, { positionals: 1, usage: USAGE });
  if (positionals.length !== 1) throw usageError(`usage: ${USAGE}`);
  const flow = flowStatus(env, { taskId: positionals[0] });
  if (values.json) out(JSON.stringify(flow));
  else for (const line of renderFlow(flow)) out(line);
  return 0;
}
