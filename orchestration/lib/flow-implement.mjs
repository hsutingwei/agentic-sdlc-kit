// An implementer started by the kit (asdk flow next --implement).
//
// Where the flow would hand a task back to whoever implements, the kit can start
// the implementer itself: one headless session in the task's worktree
// (adapters/claude-code/implementer.mjs), told what the task is and, when the
// change came back, why. The reply is the agent's report, and the kit checks it
// against the commit as it checks any report. Nothing the session says of itself
// is taken for a result: the flow reads the worktree and the records again.
//
// It is told why a change came back from what the kit has on record: the end of
// what the failed gate step printed, the findings a reviewer proved, what the
// report check found, or the reason a person gave (asdk flow refuse).
//
// It is not started, and a person is asked, when: the task has no brief; the
// quota is nearly used up; the kit has started as many implementers for the task
// as the project allows; one was started for this very reason and left the
// commit as it was. After a run a person is asked when the session ran out
// of time or ended in an error, when its reply held no report, and when it was
// refused an action and the task is not ready: an implementer that needs a
// permission is not a failed one.
//
// What the session printed is kept in the kit's data, outside the repository.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git, headSha } from '../../core/git.mjs';
import { integrationBranch } from '../../core/project.mjs';
import { runImplementer } from '../../adapters/claude-code/implementer.mjs';
import { dataPath } from '../../collector/lib/paths.mjs';
import { quotaState, recordSnapshot } from '../../collector/lib/quota.mjs';
import { findProject, loadConfig } from '../../collector/lib/registry.mjs';
import { readWorktreeMarker } from '../../collector/lib/state.mjs';
import { appendEvent, makeEvent } from '../../collector/lib/store.mjs';
import { loadTasks } from '../../collector/lib/tasks.mjs';
import { taskBrief } from '../../governance/gate/brief.mjs';
import { loadProfiles, resolveRole, selectProfile } from '../../governance/profiles/profiles.mjs';
import { loadImplementConfig } from './implement-config.mjs';
import { briefHashes, checkTaskReport, ISSUE_KINDS } from './report-check.mjs';

const LF = String.fromCharCode(10);
/** No implementer is started while a window of the quota is this full (percent). */
export const QUOTA_STOP = Object.freeze({ five_hour: 80, seven_day: 90 });
// Of a reviewer's findings and of a gate's output, at most this much goes into the prompt.
const MAX_WHY_CHARS = 8000;

const stamp = (d) => d.toISOString().split('-').join('').split(':').join('').slice(0, 15) + 'Z';
const cut = (text) => (text.length > MAX_WHY_CHARS ? `${text.slice(0, MAX_WHY_CHARS)}${LF}[cut: ${text.length - MAX_WHY_CHARS} more characters]` : text);

/** Why an implementer is started, from the stop of the flow that hands the task back. */
export function reasonOf(stop) {
  if (stop.sent_back) return stop.reason; // 'gate' | 'finding'
  return { no_commits: 'first', conflict: 'conflict', no_report: 'report_missing', report_issues: 'report', person_refused: 'person' }[stop.reason] ?? null;
}

/** The newest JSON file of a folder that names `sha` and that `wanted` takes, with its path. */
function newest(dir, sha, wanted = () => true) {
  if (!existsSync(dir)) return null;
  let best = null;
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    try {
      const value = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
      if (value.head_sha === sha && wanted(value)) best = { value, file: path.join(dir, name) };
    } catch {
      // A file that cannot be read says nothing.
    }
  }
  return best;
}

/** What the kit has on record about why the change came back, as text for the implementer. */
function whyText(env, { why, flow, stop }) {
  const data = (...parts) => dataPath(env, ...parts);
  if (why === 'gate') {
    const run = newest(data('gates', flow.project, flow.head), flow.head, (s) => s.result !== 'pass');
    const log = run ? `${run.file.slice(0, -'.json'.length)}.log` : null;
    const said = log && existsSync(log) ? readFileSync(log, 'utf8').trimEnd() : null;
    const steps = run ? run.value.steps.map((s) => `${s.name}: ${s.result}`).join(', ') : null;
    return [`Gate ${run?.value.gate ?? ''} did not pass on commit ${flow.head}, twice.`.split('  ').join(' '), steps ? `Its steps: ${steps}.` : null, said ? `The end of what the failed step printed:${LF}${LF}${cut(said)}` : null, 'Mend the change so that the gate passes, and commit.'].filter(Boolean).join(LF);
  }
  if (why === 'finding') {
    const dir = flow.counts.last_review?.dir;
    const file = dir ? data(...String(dir).split('/'), 'verdict.json') : null;
    let findings = [];
    if (file && existsSync(file)) {
      const { final } = JSON.parse(readFileSync(file, 'utf8'));
      findings = (final?.findings ?? []).filter((f) => f.class === 'act_on' && f.proven);
    }
    const told = findings.map((f) => {
      const test = f.reproduction?.test ? `${LF}The test that shows it (it fails on this commit):${LF}${LF}${f.reproduction.test.trimEnd()}` : '';
      return `- ${f.id}: ${f.title}${f.file ? ` (${f.file}${Number.isInteger(f.line) ? `, line ${f.line}` : ''})` : ''}${f.detail ? `${LF}  ${f.detail}` : ''}${test}`;
    });
    return [`A reviewer did not pass commit ${flow.head}, and the kit proved ${findings.length === 1 ? 'this finding' : 'these findings'} by running the test the reviewer gave:`, cut(told.join(LF + LF)) || '(the findings could not be read from the records)', 'Mend what the findings show, add a test for each to the tests of the project, and commit.'].join(LF + LF);
  }
  if (why === 'person') {
    const said = flow.stages.find((s) => s.id === 'person_review')?.evidence.said;
    return [`A person reviewed commit ${flow.head} and did not pass it.`, said ? `What the person said: ${said}` : 'The person gave no reason on record.', 'Change the work accordingly, and commit.'].join(LF);
  }
  if (why === 'report' || why === 'report_missing') {
    const check = newest(data('agent-reports', flow.project, flow.head), flow.head);
    const issues = (check?.value.issues ?? []).map((i) => `- ${ISSUE_KINDS[i.kind] ?? i.kind}${i.detail ? `: ${i.detail}` : ''}`);
    if (why === 'report_missing' || issues.length === 0) return `The change is committed (${flow.head}), and no report of it was checked. Change nothing unless the report would be untrue; reply with the report of the change as it is.`;
    return [`The report you gave disagrees with commit ${flow.head}:`, issues.join(LF), 'Reply with a report that is true of the commit. Change the commit only where the report was right and the commit is wrong.'].join(LF);
  }
  if (why === 'conflict') return `Rebasing the branch onto ${flow.integration} stopped on conflicts, and the rebase was undone. Rebase onto ${flow.integration} yourself, resolve the conflicts so that the change does what it did, run the tests, and reply with the report.`;
  return null;
}

/** What the implementer is told. */
export function implementerPrompt({ taskId, flow, brief, why, whySaid, withAgent }) {
  const hash = [...briefHashes(brief.text)][0];
  const lines = [`Implement task ${taskId} in this worktree: branch ${flow.branch}, to be merged into ${flow.integration}.`];
  if (brief.from === 'branch') lines.push(`The brief is briefs/${taskId}.json. Its SHA-256, for your report, is ${hash}.`);
  else lines.push(`The brief is below; it is kept outside the repository, so do not add it to the change. Its SHA-256, for your report, is ${hash}.`, '', '--- brief ---', brief.text.trimEnd(), '--- end of the brief ---');
  if (why !== 'first') lines.push('', 'This is not the first time: the change came back.', '', whySaid);
  lines.push('', 'Work inside the scope of the brief. Commit your work on this branch. Do not merge, push, review or end the task: the flow of the task does that.');
  // A project's own implementer agent says how it works and how it reports. Without one, the rules of the project do.
  lines.push(withAgent ? 'Your final message is your report, as your instructions describe it.' : 'Your final message is your report: one JSON object in the agent-report format (AGENTS.md, "Reporting"), and nothing else.');
  return lines.join(LF);
}

/**
 * Starts one implementer for the task, where the flow hands it back.
 *
 * @param {{ taskId: string, flow: object, stop: object, claude: object, timeoutMs?: number, now?: () => Date }} options
 *   `flow`, `stop`: where the task stands and the stop of the flow that hands it back (flow-next.mjs)
 * @returns {{ started: boolean, result?: string, dir?: string,
 *             person?: { reason: string, limit?: number, runs?: number, window?: string, used_pct?: number, minutes?: number, problem?: string, denied?: string[] } }}
 *   `started: false` without `person`: the flow's own stop stands (nothing an implementer is started for).
 *   `person`: a person is asked, and why.
 */
export function implementOnce(env, { taskId, flow, stop, claude, timeoutMs, now = () => new Date() }) {
  const why = reasonOf(stop);
  if (!why) return { started: false };
  const task = loadTasks(env).get(taskId);
  const project = findProject(loadConfig(env), flow.project);
  const root = project.root;
  const config = loadImplementConfig(root);
  const wt = readWorktreeMarker(env, project.id, taskId).path;

  // Not twice for one reason at one commit: an implementer that was told and left the commit as it was
  // is not told again. And one that ended at this commit without a report is not asked for it by a second run.
  const here = task.implement_runs.filter((r) => r.head_after === flow.head);
  if (here.some((r) => r.reason === why) || (why === 'report_missing' && here.length > 0)) return { started: false, person: { reason: 'implementer_no_progress', why } };
  const runs = task.implement_runs.length;
  if (runs >= config.max_runs_per_task) return { started: false, person: { reason: 'implement_limit', limit: config.max_runs_per_task, runs } };
  const base = git(['rev-parse', `refs/heads/${integrationBranch(root, project)}`], { cwd: root, env });
  const brief = taskBrief(env, { repo: root, ref: base, task });
  if (!brief) return { started: false, person: { reason: 'no_brief_to_implement' } };
  const at = now();
  for (const [window, limit] of Object.entries(QUOTA_STOP)) {
    const seen = quotaState(env).windows[window];
    // A window that has reset since it was read says nothing of now.
    const reset = seen?.resets_at ? Date.parse(seen.resets_at) <= at.getTime() : false;
    if (seen && !reset && seen.used_pct >= limit) return { started: false, person: { reason: 'quota', window, used_pct: seen.used_pct, limit } };
  }

  // The model and the effort of the implementer of the task's profile, at the risk the task has now.
  const profiles = loadProfiles(root);
  const profile = task.profile ? profiles.profiles[task.profile] : selectProfile(env, profiles).profile;
  const role = resolveRole(profile, 'implementer', flow.risk.effective);
  const withAgent = existsSync(path.join(wt, '.claude', 'agents', `${config.agent}.md`));
  const prompt = implementerPrompt({ taskId, flow, brief, why, whySaid: whyText(env, { why, flow, stop }), withAgent });

  const rel = ['implement', project.id, taskId, `${runs + 1}-${stamp(at)}`];
  const dir = dataPath(env, ...rel);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'prompt.txt'), prompt + LF);
  const before = headSha(wt, env);
  const timeout = timeoutMs ?? config.timeout_minutes * 60000;
  const run = runImplementer({ claude, cwd: wt, prompt, model: role.model, effort: role.effort, agent: withAgent ? config.agent : null, allowed: config.allowed_tools, env, timeoutMs: timeout });
  writeFileSync(path.join(dir, 'stream.jsonl'), run.stream);
  if (run.text !== undefined) writeFileSync(path.join(dir, 'reply.txt'), run.text + LF);
  if (run.windows?.length) recordSnapshot(env, { windows: run.windows, source: 'stream-json', now: now() });

  // The reply is the report. It is checked against the worktree as it is now, like any report.
  let report = null;
  if (run.ok) {
    try {
      const checked = checkTaskReport(env, { taskId, text: run.text, now: now() });
      report = checked.issues.some((i) => i.kind === 'no_report') ? 'none' : checked.verdict;
    } catch {
      // what cannot be checked is said by the flow when it reads the task again
    }
  }
  const status = run.timed_out ? 'timeout' : run.ok ? 'done' : 'failed';
  const headAfter = headSha(wt, env);
  appendEvent(
    env,
    makeEvent(
      {
        source: 'orchestrator',
        event: 'implement.run',
        project_id: project.id,
        task_id: taskId,
        worktree: taskId,
        data: {
          attempt: runs + 1,
          reason: why,
          status,
          model: role.model,
          effort: role.effort,
          agent: withAgent ? config.agent : undefined,
          exit: run.exit ?? undefined,
          wall_ms: run.wall_ms,
          turns: run.num_turns,
          cost_usd: run.cost_usd,
          denials: run.denials.length,
          head_before: before,
          head_after: headAfter,
          report: report ?? undefined,
          claude_version: run.loaded?.version,
          dir: rel.join('/'),
        },
      },
      now(),
    ),
  );

  const after = headAfter;
  const result = `${why}: ${status}${report ? `, ${report === 'none' ? 'no report' : `report ${report}`}` : ''}`;
  if (run.timed_out) return { started: true, result, dir, person: { reason: 'implementer_timeout', minutes: Math.round(timeout / 60000) } };
  if (!run.ok) return { started: true, result, dir, person: { reason: 'implementer_failed', problem: run.problem } };
  // Refused an action and not done: it waits for a person, and is not a failure.
  if (run.denials.length > 0 && report !== 'PASS') return { started: true, result, dir, person: { reason: 'permission_needed', denied: run.denials } };
  // A reply that holds no report is not asked for one by a second session: a person reads what it said.
  if (report === 'none') return { started: true, result, dir, person: { reason: 'implementer_no_report', committed: after !== before } };
  return { started: true, result, dir };
}
