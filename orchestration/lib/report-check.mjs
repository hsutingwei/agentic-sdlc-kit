// An agent's report against what is there.
//
// What an agent says when it hands work back is a claim (core contract
// `agent-report`), and a claim is checked, not trusted:
//
//   task_id, brief_sha256   against the task and its brief on the integration branch
//   head_sha                against the commit the task branch is at
//   changed_files           against the files that commit changes
//   checks                  against what the kit itself recorded for that commit
//   acceptance              against the criteria of the brief
//
// The answer is one of three words. PASS: nothing in the report disagrees with
// what is there. ISSUES: something does, or the report itself says something is
// not done; each is listed for a person. BLOCKED: the agent says it could not do
// the work. Things that could not be compared are notes and change no answer.
//
// Nothing here decides whether a change merges: the gate, the scope check and
// the reviews do (ADR-0010). Nothing here needs a model either.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ruleError, usageError } from '../../core/errors.mjs';
import { git, headSha, isClean } from '../../core/git.mjs';
import { integrationBranch } from '../../core/project.mjs';
import { validateContract } from '../../core/validate.mjs';
import { dataPath } from '../../collector/lib/paths.mjs';
import { findProject, loadConfig } from '../../collector/lib/registry.mjs';
import { readWorktreeMarker } from '../../collector/lib/state.mjs';
import { appendEvent, makeEvent } from '../../collector/lib/store.mjs';
import { loadTaskRecords } from '../../collector/lib/tasks.mjs';
import { taskBrief } from '../../governance/gate/brief.mjs';
import { changedPaths } from '../../governance/gate/risk.mjs';
import { findReport } from './report-text.mjs';

export const VERDICTS = ['PASS', 'ISSUES', 'BLOCKED'];

/** What leaves something for a person to look at. */
export const ISSUE_KINDS = {
  no_report: 'no agent report was found in the reply',
  invalid: 'the report is not a valid agent report',
  task_id: 'the report is for another task',
  brief_hash: "brief_sha256 is not the hash of the task's brief",
  head_sha: 'head_sha is not the commit the branch is at',
  files_not_reported: 'the change touches a file that changed_files leaves out',
  files_not_changed: 'changed_files names a file the change does not touch',
  check_contradicted: 'a check reported as passed did not pass on that commit',
  check_not_passed: 'the report itself says a check did not pass',
  acceptance_missing: 'a criterion of the brief has no entry',
  acceptance_unknown: 'an entry is for a criterion the brief does not have',
  acceptance_not_met: 'a criterion is reported as not met',
  acceptance_not_verified: 'a criterion is reported as not verified',
  status_partial: 'the agent reports the work as partial',
};

/** What could not be compared, or is worth saying; it changes no verdict. */
export const NOTE_KINDS = {
  no_brief: 'the integration branch has no brief for the task: its hash and criteria were not compared',
  check_unverified: 'a check reported as passed has no result recorded for that commit',
  check_not_run: 'the report lists a check as not run',
  no_evidence: 'a criterion is reported as met with no evidence',
  uncommitted: 'the worktree has changes that no commit holds',
};

const BACKSLASH = String.fromCharCode(92);
const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);
const SHA = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
const BLOCKED_STATUS = ['blocked', 'failed'];
const KINDS_OF_CHECK = ['lint', 'build', 'unit', 'integration', 'ui', 'static'];
const RANK = { pass: 0, fail: 1, error: 2 };

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v : []);

/** A path as git writes it: forward slashes, no leading "./". */
function repoPath(p) {
  let s = String(p).split(BACKSLASH).join('/');
  while (s.startsWith('./')) s = s.slice(2);
  return s;
}

/**
 * The hashes a brief may rightly have. Git may check a file out with other line
 * ends than it stores (core.autocrlf), and the agent hashes the file it was given.
 */
export function briefHashes(text) {
  const unix = text.split(CR + LF).join(LF);
  return new Set([sha256(text), sha256(unix), sha256(unix.split(LF).join(CR + LF))]);
}

/**
 * Checks one report. Everything it is compared with is given, so the same check
 * serves a task in its worktree and a run of an experiment long after.
 *
 * @param {object} facts
 * @param {string} facts.taskId
 * @param {object | null} facts.report          the report, or null when the reply held none
 * @param {{ text: string, brief: object } | null} [facts.brief]  the brief on the integration branch
 * @param {string | null} [facts.head]          the commit the branch is at
 * @param {string[] | null} [facts.changed]     the files that commit changes; null when not known
 * @param {Array<{ check: string, result: string }>} [facts.results]  what the kit recorded for `head`, oldest first
 * @param {boolean} [facts.clean]               false when the worktree has uncommitted changes
 * @returns {{ verdict: 'PASS' | 'ISSUES' | 'BLOCKED', status: string | null, head_sha: string | null,
 *             issues: Array<{ kind: string, detail?: string }>, notes: Array<{ kind: string, detail?: string }> }}
 */
export function checkReport({ taskId, report, brief = null, head = null, changed = null, results = [], clean = true }) {
  const issues = [];
  const notes = [];
  const issue = (kind, detail) => issues.push(detail === undefined ? { kind } : { kind, detail: String(detail).slice(0, 200) });
  const note = (kind, detail) => notes.push(detail === undefined ? { kind } : { kind, detail: String(detail).slice(0, 200) });
  const done = (status) => ({ verdict: BLOCKED_STATUS.includes(status) ? 'BLOCKED' : issues.length ? 'ISSUES' : 'PASS', status, head_sha: head, issues, notes });

  if (!clean) note('uncommitted');
  if (!isObject(report)) {
    issue('no_report');
    return done(null);
  }
  const valid = validateContract('agent-report', report);
  if (!valid.valid) issue('invalid', `${valid.errors[0].path} ${valid.errors[0].message}`);
  const status = typeof report.status === 'string' ? report.status : null;

  if (report.task_id !== taskId) issue('task_id', report.task_id);

  if (!brief) note('no_brief');
  else if (typeof report.brief_sha256 === 'string' && !briefHashes(brief.text).has(report.brief_sha256.toLowerCase())) issue('brief_hash');

  // A shortened hash of the right commit is a fault of form (already said above), not another commit.
  const said = typeof report.head_sha === 'string' ? report.head_sha.toLowerCase() : null;
  if (head && said && said !== head && !(said.length >= 7 && !SHA.test(said) && head.startsWith(said))) issue('head_sha', said.slice(0, 64));

  if (changed && Array.isArray(report.changed_files)) {
    const there = new Set(changed.map(repoPath));
    const told = new Set(report.changed_files.filter((f) => typeof f === 'string').map(repoPath));
    for (const f of [...there].sort()) if (!told.has(f)) issue('files_not_reported', f);
    for (const f of [...told].sort()) if (!there.has(f)) issue('files_not_changed', f);
  }

  // The latest result the kit has for each kind of check on that commit.
  const recorded = new Map();
  for (const r of results) if (KINDS_OF_CHECK.includes(r.check)) recorded.set(r.check, r.result);
  for (const c of list(report.checks)) {
    if (!isObject(c) || typeof c.check !== 'string') continue;
    if (c.result === 'pass') {
      if (!recorded.has(c.check)) note('check_unverified', c.check);
      else if (recorded.get(c.check) !== 'pass') issue('check_contradicted', `${c.check}: reported pass, recorded ${recorded.get(c.check)}`);
    } else if (c.result === 'not_run') note('check_not_run', c.check);
    else issue('check_not_passed', `${c.check}: ${c.result}`);
  }

  const entries = list(report.acceptance).filter((a) => isObject(a) && typeof a.id === 'string');
  if (brief) {
    const criteria = brief.brief.acceptance_criteria.map((c) => c.id);
    for (const id of criteria) if (!entries.some((a) => a.id === id)) issue('acceptance_missing', id);
    for (const a of entries) if (!criteria.includes(a.id)) issue('acceptance_unknown', a.id);
  }
  for (const a of entries) {
    // An entry with no status of the contract is a fault of form (already said above): it reports nothing.
    if (a.status === 'not_met') issue('acceptance_not_met', a.id);
    else if (a.status === 'not_verified') issue('acceptance_not_verified', a.id);
    else if (a.status === 'met' && (typeof a.evidence !== 'string' || a.evidence.trim() === '')) note('no_evidence', a.id);
  }

  if (status === 'partial') issue('status_partial');
  return done(status);
}

/**
 * What the kit itself recorded for one commit, oldest first: the steps of every
 * gate run on it, by kind, and checks recorded on it outside a gate (`asdk verify
 * run --record`). A kind with several steps in one gate run is as good as its worst.
 */
const stamp = (d) => d.toISOString().split('-').join('').split(':').join('').split('.')[0] + 'Z';

export function recordedResults(env, { projectId, sha, verifications = [] }) {
  const found = [];
  const dir = dataPath(env, 'gates', projectId, sha);
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      let summary;
      try {
        summary = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
      } catch {
        continue; // an unreadable summary is left out
      }
      if (summary.head_sha !== sha) continue;
      const worst = new Map();
      for (const s of list(summary.steps)) {
        if (!(s.result in RANK)) continue; // a skipped step says nothing
        if (!worst.has(s.kind) || RANK[s.result] > RANK[worst.get(s.kind)]) worst.set(s.kind, s.result);
      }
      for (const [check, result] of worst) found.push({ check, result, ts: String(summary.finished_at ?? '') });
    }
  }
  // A check a gate recorded speaks for the whole gate, not for one kind; the steps above are exact.
  for (const v of verifications) if (v.sha === sha && !v.gate && KINDS_OF_CHECK.includes(v.check)) found.push({ check: v.check, result: v.result, ts: String(v.ts ?? '') });
  return found.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0)).map(({ check, result }) => ({ check, result }));
}

/**
 * Checks the report in an agent's reply against the task's worktree as it is now,
 * and records the answer. Run it when the agent hands back, before `wt finish`:
 * a rebase there gives the change a new commit, which the report cannot name.
 *
 * @param {{ taskId: string, text: string, record?: boolean, now?: Date }} options
 * @returns the result of checkReport, with `candidates`: how many reports the reply held
 */
export function checkTaskReport(env, { taskId, text, record = true, now }) {
  const task = loadTaskRecords(env).get(taskId);
  if (!task) throw ruleError(`task ${taskId} has not been started`);
  if (task.status === 'ended') throw ruleError(`task ${taskId} has ended`);
  const project = findProject(loadConfig(env), task.project_id);
  if (!project) throw usageError(`project ${task.project_id} is not registered`);
  const marker = readWorktreeMarker(env, project.id, taskId);
  if (marker?.merged) throw ruleError(`task ${taskId} is merged already; a report is checked against the task branch before the merge`);
  if (!marker || !existsSync(marker.path)) throw ruleError(`task ${taskId} has no worktree`);

  const integration = integrationBranch(project.root, project);
  const base = git(['rev-parse', `refs/heads/${integration}`], { cwd: project.root, env });
  const head = headSha(marker.path, env);
  const { report, candidates } = findReport(text);
  const result = checkReport({
    taskId,
    report,
    // The brief as the integration branch has it, or as it was recorded for the task, like the scope check: a branch cannot change its own.
    brief: taskBrief(env, { repo: project.root, ref: base, task }),
    head,
    changed: changedPaths(marker.path, env, { base, head }),
    results: recordedResults(env, { projectId: project.id, sha: head, verifications: task.verifications }),
    clean: isClean(marker.path, env),
  });
  if (record) {
    // The whole answer is kept beside the gate summaries of the commit, for the page a reviewer
    // reads: which sentence of the report disagrees, and what the agent said of each criterion.
    // The event below keeps the verdict and the counts only, as before.
    const kept = dataPath(env, 'agent-reports', project.id, head, `check-${stamp(now ?? new Date())}.json`);
    mkdirSync(path.dirname(kept), { recursive: true });
    writeFileSync(kept, `${JSON.stringify({ schema_version: 1, task_id: taskId, head_sha: head, checked_at: (now ?? new Date()).toISOString(), ...result, candidates, report: report ?? null }, null, 2)}${String.fromCharCode(10)}`);
    appendEvent(
      env,
      makeEvent(
        {
          source: 'orchestrator',
          event: 'agent-report.check',
          project_id: project.id,
          task_id: taskId,
          worktree: marker.slot,
          data: {
            verdict: result.verdict,
            status: result.status ?? undefined,
            head_sha: head ?? undefined,
            issues: result.issues.length,
            notes: result.notes.length,
            // Kinds only: a path or a criterion is shown to the person and not kept.
            kinds: [...new Set(result.issues.map((i) => i.kind))].sort().join(',') || undefined,
          },
        },
        now,
      ),
    );
  }
  return { ...result, candidates };
}
