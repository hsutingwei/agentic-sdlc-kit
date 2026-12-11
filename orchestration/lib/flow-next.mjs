// asdk flow next: goes on with a task as far as a machine can, and says why it stopped.
//
// It reads where the task stands (flow.mjs), does the one thing the kit can do
// there, and reads again: `wt finish` for the gate, the scope and the merge, a
// reviewer agent for a review that is owed. What it does is done by the commands
// there were, so every result is recorded by them and not by this module.
//
// It stops in one of four ways:
//
//   merged       the change is on the integration branch; a person accepts it and ends the task
//   person       only a person can go on: a brief, a review, a finding nobody proved, a limit reached
//   implementer  the change is not ready, or goes back: no commit, no report, a conflict, a failed gate, a proven finding
//   ended        the task has ended
//
// Unlike `wt finish` it waits for the brief and for a checked report, from medium
// risk on (flow.mjs, FULL_FROM).
//
// Sending back. A gate that fails is run once more on the same commit: one that
// passes then did not send the change back. A gate that fails twice, or a finding
// a reviewer proved, sends the change back to whoever implements, once per task,
// and that is recorded (`flow.sent_back`, with the id of the change). The next
// time it would send a change back it stops for a person instead. A version is
// told by the id of its change, so running this again on a change that was sent
// back sends nothing back twice.
//
// Reviewer agents. It starts as many as are still owed, and none when that would
// take the task over `max_runs_per_task` (.asdk/review.json): it stops for a
// person. A reviewer that ended without a verdict (a timeout, a permission it
// did not have, an answer that is no verdict) is not a failed review: it stops
// for a person too.
//
// Implementers. With `implement`, where it would stop for whoever implements it
// starts an implementer instead and goes on with what that one made
// (flow-implement.mjs says when it does not, and asks a person). Without it
// nothing is started: the stop is the same as before.

import { ruleError } from '../../core/errors.mjs';
import { dataPath } from '../../collector/lib/paths.mjs';
import { findProject, loadConfig } from '../../collector/lib/registry.mjs';
import { appendEvent, makeEvent } from '../../collector/lib/store.mjs';
import { loadReviewConfig } from '../../governance/review/config.mjs';
import { writeReviewPage } from '../../governance/review/page.mjs';
import { runReview } from '../../governance/review/run.mjs';
import { flowStatus } from './flow.mjs';
import { implementOnce } from './flow-implement.mjs';
import { finishWorktree } from './worktree.mjs';

/** Changes the flow sends back by itself, per task. */
export const SEND_BACKS = 1;
// More steps than a task can need: the gate, the gate again, reviewers, the merge, with room to spare.
const MAX_STEPS = 8;
// With implementers started on the way there are more: each one, and the gate and the reviewers of what it made.
const IMPLEMENT_STEPS = 12;

/**
 * @param {{ taskId: string, claude?: object, implement?: boolean, implementer?: object, implementTimeoutMs?: number, now?: Date }} options
 *   `claude`: how reviewer agents are started (as for runReview); `implement`: start an implementer where the task
 *   goes back to whoever implements; `implementer`: how one is started (default: as `claude`)
 * @returns {{ stop: { kind: 'merged' | 'person' | 'implementer' | 'ended', reason: string, stage: string | null, command: string | null,
 *             sent_back?: boolean, already?: boolean, page?: string, notes?: string[], implementer?: object },
 *             steps: Array<{ did: 'finish' | 'review' | 'implement', result: string }>, flow: object }}
 */
export function flowNext(env, { taskId, claude, implement = false, implementer, implementTimeoutMs, now }) {
  const steps = [];
  const stage = (flow, id) => flow.stages.find((s) => s.id === id);
  const open = (s) => ['owed', 'failed', 'waiting_person'].includes(s.state);

  // One turn: what stops the flow, or null when the kit did something and the task is read again.
  const turn = (flow) => {
    const stop = (kind, reason, at, more = {}) => ({ stop: { kind, reason, stage: at?.id ?? null, command: at?.command ?? null, ...more }, steps, flow });
    if (flow.ended) return stop('ended', flow.ended.outcome, null);
    if (flow.merged) return stop('merged', 'accept_and_end', stage(flow, 'acceptance'));
    if (flow.worktree !== 'there') throw ruleError(`task ${taskId} has no worktree: the flow goes on from the commit a task branch is at`);

    const project = findProject(loadConfig(env), flow.project);
    const finish = () => {
      try {
        const result = finishWorktree(env, { taskId, now });
        steps.push({ did: 'finish', result: result.merged ? 'merged' : result.reason });
      } catch (err) {
        // A rebase that hit conflicts is a stop of the flow, read at the next turn. Anything else is said as it is.
        if (stage(flowStatus(env, { taskId }), 'implementation').reason !== 'conflict') throw err;
        steps.push({ did: 'finish', result: 'conflict' });
      }
    };
    // The change goes back by itself once; after that a person decides.
    const sendBack = (reason, at, more = {}) => {
      const before = flow.counts.sent_back;
      if (flow.change_id && before.some((b) => b.change === flow.change_id)) return stop('implementer', reason, at, { sent_back: true, already: true, ...more });
      if (before.length >= SEND_BACKS) return stop('person', 'sent_back_before', at, { would_send_back: reason, ...more });
      appendEvent(env, makeEvent({ source: 'orchestrator', event: 'flow.sent_back', project_id: flow.project, task_id: taskId, worktree: taskId, data: { reason, head_sha: flow.head, change_id: flow.change_id ?? undefined } }, now));
      return stop('implementer', reason, at, { sent_back: true, ...more });
    };

    const brief = stage(flow, 'brief');
    if (open(brief)) return stop('person', brief.reason, brief);

    const made = stage(flow, 'implementation');
    if (open(made)) return stop('implementer', made.reason, made);

    // A person who did not pass the change has answered: nothing is run on it, it goes back.
    const person = stage(flow, 'person_review');
    if (person.state === 'failed') return stop('implementer', person.reason, person);

    const report = stage(flow, 'report');
    if (report.state === 'unknown') return stop('person', report.reason, report);
    if (open(report)) return stop(report.state === 'waiting_person' ? 'person' : 'implementer', report.reason, report);

    const gate = stage(flow, 'gate');
    if (gate.state === 'unknown') throw ruleError(`task ${taskId}: ${gate.reason === 'no_gate_config' ? 'the project has no gate configuration' : gate.reason}`);
    if (gate.state === 'owed') {
      finish();
      return null;
    }
    if (gate.state === 'failed') {
      // Once more on the same commit: a gate that passes then wavered, and nothing is sent back.
      if (flow.counts.gate_fails < 2) {
        finish();
        return null;
      }
      return sendBack('gate', gate);
    }
    if (gate.state === 'waiting_person') return stop('person', gate.reason, gate, page(env, taskId));

    const agents = stage(flow, 'agent_review');
    if (agents.state === 'failed') {
      const last = flow.counts.last_review;
      const notes = last?.dir ? { notes: [dataPath(env, ...String(last.dir).split('/'), 'note.md')] } : {};
      if (last?.status === 'done' && last.proven > 0) return sendBack('finding', agents, notes);
      return stop('person', 'review_not_proven', agents, { ...notes, ...page(env, taskId) });
    }
    if (agents.state === 'owed') {
      if (flow.counts.last_review && flow.counts.last_review.status !== 'done') return stop('person', 'reviewer_no_verdict', agents);
      const owed = agents.evidence.short.agent + agents.evidence.short.agent_or_person;
      const limit = loadReviewConfig(project.root).max_runs_per_task;
      if (flow.counts.reviewer_runs + owed > limit) return stop('person', 'review_limit', agents, { limit, reviewer_runs: flow.counts.reviewer_runs });
      const result = runReview(env, { taskId, count: owed, claude, ...(now ? { now: () => now } : {}) });
      steps.push({ did: 'review', result: result.runs.map((r) => (r.status === 'done' ? r.decision : r.status)).join(', ') });
      return null;
    }

    if (person.state === 'waiting_person') return stop('person', person.reason, person, page(env, taskId));

    // Everything the merge waits for is there. It is tried three times for one version of the change, no more.
    const since = steps.slice(steps.findLastIndex((s) => s.did === 'implement') + 1);
    if (since.filter((s) => s.did === 'finish').length >= 3) throw unsettled();
    finish();
    return null;
  };
  const unsettled = () => ruleError(`the flow of ${taskId} did not settle after ${steps.length} step(s): ${steps.map((s) => `${s.did} (${s.result})`).join(', ')}`);

  for (let step = 0; step < MAX_STEPS + (implement ? IMPLEMENT_STEPS : 0); step++) {
    const flow = flowStatus(env, { taskId });
    const said = turn(flow);
    if (!said) continue;
    if (!implement || said.stop.kind !== 'implementer') return said;
    // The task goes back to whoever implements, and the kit was asked to start one (flow-implement.mjs).
    const run = implementOnce(env, { taskId, flow, stop: said.stop, claude: implementer ?? claude, timeoutMs: implementTimeoutMs, ...(now ? { now: () => now } : {}) });
    if (run.started) steps.push({ did: 'implement', result: run.result });
    if (run.person) {
      const kept = run.dir ? { dir: run.dir } : {};
      return { stop: { kind: 'person', reason: run.person.reason, stage: said.stop.stage, command: null, handed_back: said.stop.reason, implementer: { ...run.person, ...kept } }, steps, flow: run.started ? flowStatus(env, { taskId }) : flow };
    }
    if (!run.started) return said;
  }
  throw unsettled();
}

/** The page for the person who is asked; one that cannot be written stops nothing. */
function page(env, taskId) {
  try {
    return { page: writeReviewPage(env, { taskId }).file };
  } catch {
    return {};
  }
}
