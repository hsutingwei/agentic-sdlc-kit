// The commands of a person in the flow of a task (R5).
//
//   approve  a person passes the change they read; the flow then goes on to the merge (flow-next.mjs)
//   refuse   a person does not pass it and says why; it goes back to whoever implements
//   accept   a person accepts what was merged, and the task ends
//
// A person names the change they read: `--change`, the id the page and the flow
// print. The review is recorded only while the task branch still carries that
// change, so a pass cannot land on a change that was changed after it was read.
// It is recorded with the id of the change, and so it counts at the commit a
// rebase gives that change (governance/gate/policy.mjs, reviewsOf).
//
// These record what a person decided; they do not know that a person ran them.
// Whoever can run the kit's commands can run these: a guard rail, not a sandbox.

import { ruleError, usageError } from '../../core/errors.mjs';
import { COMPLETED_BY, endTask, loadTasks, verifyTask } from '../../collector/lib/tasks.mjs';
import { reviewsOf } from '../../governance/gate/policy.mjs';
import { flowStatus } from './flow.mjs';

/** The fewest characters of the id of a change a person may name it by. */
export const MIN_CHANGE = 8;

/**
 * Records the review of a person of the change a task branch carries.
 *
 * @param {{ taskId: string, change: string, result: 'pass' | 'fail', reason?: string, now?: Date }} options
 *   `change`: the id of the change the person read, or its first characters (MIN_CHANGE at least)
 * @returns {{ recorded: boolean, why: 'ended' | 'merged' | 'already' | null, change: string | null, head: string | null, flow: object }}
 *   `why`: why nothing was recorded. `already`: the same answer of a person to this change is on record.
 */
export function reviewByPerson(env, { taskId, change, result, reason, now }) {
  const named = String(change ?? '').toLowerCase();
  if (named.length < MIN_CHANGE || named.length > 40 || !/^[0-9a-f]+$/.test(named)) {
    throw usageError(`--change is the id of the change you read, as the page prints it: ${MIN_CHANGE} to 40 hex digits`);
  }
  const flow = flowStatus(env, { taskId });
  const nothing = (why) => ({ recorded: false, why, change: flow.change_id, head: flow.head, flow });
  if (flow.ended) return nothing('ended');
  if (flow.merged) return nothing('merged');
  if (flow.worktree !== 'there') throw ruleError(`task ${taskId} has no worktree: there is no commit to review`);
  const made = flow.stages.find((stage) => stage.id === 'implementation');
  if (made.reason === 'no_commits') throw ruleError(`task ${taskId} has no commit yet: there is nothing to review`);
  if (made.reason === 'uncommitted') throw ruleError(`the worktree of ${taskId} has uncommitted changes: a review is of a commit`);
  if (!flow.change_id) {
    throw ruleError(`the change of ${taskId} cannot be told, so it cannot be named. A review of the commit itself: asdk task verify ${taskId} --check review --result <pass|fail> --executor human --sha ${flow.head}`);
  }
  if (!flow.change_id.startsWith(named)) {
    throw ruleError(
      `the change of ${taskId} is ${flow.change_id.slice(0, 12)} now, not ${named}: it was changed after you read it, or the id is of another task. ` +
        `Nothing was recorded. asdk review page --task ${taskId} writes the page of the change as it is`,
    );
  }
  // The same answer to the same change is on record once.
  const reviews = reviewsOf(loadTasks(env).get(taskId).verifications, flow.head, flow.change_id);
  const mine = reviews.findLastIndex((v) => v.executor === 'human');
  const passed = mine >= 0 && reviews[mine].result === 'pass';
  // A pass stands while no review failed after it; a refusal stands until the person says otherwise.
  const already = result === 'pass' ? passed && !reviews.slice(mine + 1).some((v) => v.result !== 'pass') : mine >= 0 && !passed;
  if (already) return nothing('already');
  verifyTask(env, { taskId, check: 'review', result, executor: 'human', sha: flow.head, change: flow.change_id, reason, now });
  return { recorded: true, why: null, change: flow.change_id, head: flow.head, flow: flowStatus(env, { taskId }) };
}

/**
 * A person accepts what was merged, and the task ends.
 *
 * @returns {{ ended: boolean, already: string | null, without: object[], flow: object }}
 *   `already`: the outcome of a task that had ended before. `without`: the stages the task was merged
 *   without, or of which the records cannot tell.
 */
export function flowAccept(env, { taskId, completedBy, now }) {
  if (!COMPLETED_BY.includes(completedBy)) throw usageError(`--completed-by must be one of: ${COMPLETED_BY.join(', ')}`);
  const flow = flowStatus(env, { taskId });
  const without = (of) => of.stages.filter((stage) => ['missed', 'unknown'].includes(stage.state));
  if (flow.ended) return { ended: false, already: flow.ended.outcome, without: without(flow), flow };
  if (!flow.merged) {
    throw ruleError(
      `task ${taskId} is not merged into ${flow.integration}${flow.at ? ` (it stands at: ${flow.at})` : ''}. What a person accepts is what was merged: ` +
        `asdk flow next ${taskId} goes on with the task, and asdk task end ${taskId} --outcome <rejected|abandoned|deferred> ends one that will not be merged`,
    );
  }
  const stage = (id) => flow.stages.find((s) => s.id === id);
  // An acceptance that passed is on record once; one that failed is answered by this one.
  const acceptance = stage('acceptance');
  if (!(acceptance.state === 'waiting_person' && acceptance.evidence.checked_at)) {
    verifyTask(env, { taskId, check: 'acceptance', result: 'pass', executor: 'human', sha: stage('merge').evidence.merge_commit ?? undefined, now });
  }
  endTask(env, { taskId, outcome: 'accepted', completedBy, now });
  const after = flowStatus(env, { taskId });
  return { ended: true, already: null, without: without(after), flow: after };
}
