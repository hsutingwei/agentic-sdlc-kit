// The page a person reads when the kit asks them to review a commit.
//
// The kit decides that a person has to look; until now it then printed a commit
// and a command, and the person read a raw diff. Everything the kit knows of that
// commit is in its records already: why the risk is what it is, what the gate
// ran, what a reviewer agent found and proved, what the agent's own report says
// and where it disagrees with the commit. This module puts it in one place, in
// the order a decision needs it:
//
//   what is asked, why a person, WHAT WAS NOT CHECKED, findings with their
//   proofs, the diff with the risky files first and then the files a finding
//   names, what machines checked, what the agent said, how the task went, and
//   the commands last.
//
// "Not checked" holds only what the kit can tell for certain from its records.
// It is a list of gaps, not a judgement of the change.
//
// pageModel reads; page-html.mjs writes the HTML. Nothing here runs a check again.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ruleError, usageError } from '../../core/errors.mjs';
import { git, headSha, isClean, tryGit } from '../../core/git.mjs';
import { integrationBranch } from '../../core/project.mjs';
import { dataPath } from '../../collector/lib/paths.mjs';
import { findProject, loadConfig } from '../../collector/lib/registry.mjs';
import { courseOf } from '../../collector/lib/report.mjs';
import { readWorktreeMarker } from '../../collector/lib/state.mjs';
import { loadTasks, RISKS } from '../../collector/lib/tasks.mjs';
import { changeId } from '../../orchestration/lib/change-id.mjs';
import { ISSUE_KINDS } from '../../orchestration/lib/report-check.mjs';
import { changeSize, kindOf } from '../../orchestration/lib/size.mjs';
import { taskBrief } from '../gate/brief.mjs';
import { loadGateConfig } from '../gate/gate.mjs';
import { humanAccepted, mergeRule, reviewStatus } from '../gate/policy.mjs';
import { changedPaths, higherRisk, loadRiskPaths, pathMinimum } from '../gate/risk.mjs';
import { scopeCheck } from '../gate/scope.mjs';
import { loadProfiles } from '../profiles/profiles.mjs';
import { loadReviewConfig } from './config.mjs';
import { renderPage } from './page-html.mjs';

export const MAX_FILE_LINES = 400;
export const MAX_LINE_CHARS = 300;
export const MAX_TOTAL_LINES = 4000;
const LF = String.fromCharCode(10);
const KIND_ORDER = ['code', 'test', 'config', 'docs', 'other'];

/** The newest JSON file of a folder whose `head_sha` is `sha`, by the time it names; null when there is none. */
function latest(dir, sha, timeOf) {
  if (!existsSync(dir)) return null;
  let best = null;
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    try {
      const text = readFileSync(path.join(dir, name), 'utf8');
      const value = JSON.parse(text);
      if (value.head_sha !== sha) continue;
      const at = String(timeOf(value) ?? '');
      if (!best || at >= best.at) best = { at, value, text };
    } catch {
      // A file that cannot be read says nothing.
    }
  }
  return best;
}

/** A unified diff cut into its files, each with its lines and counts. */
export function filesOfDiff(diff) {
  const files = [];
  let file = null;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      file = { path: null, lines: [], added: 0, deleted: 0, binary: false };
      files.push(file);
      continue;
    }
    if (!file) continue;
    if (line.startsWith('+++ ')) {
      if (line !== '+++ /dev/null') file.path = line.slice(line.startsWith('+++ b/') ? 6 : 4);
    } else if (line.startsWith('--- ')) {
      // A deleted file is known by its old name.
      if (file.path === null && line !== '--- /dev/null') file.path = line.slice(line.startsWith('--- a/') ? 6 : 4);
    } else if (line.startsWith('rename to ')) file.path = line.slice(10);
    else if (line.startsWith('Binary files ')) {
      file.binary = true;
      // "Binary files a/x and b/y differ"
      if (file.path === null) file.path = line.slice(line.lastIndexOf(' b/') + 3, line.lastIndexOf(' differ'));
    } else if (line.startsWith('@@') || line.startsWith('+') || line.startsWith('-') || line.startsWith(' ')) {
      file.lines.push(line);
      if (line.startsWith('+')) file.added++;
      else if (line.startsWith('-')) file.deleted++;
    }
  }
  return files.filter((f) => f.path !== null);
}

/**
 * Everything the page shows, read from the task's worktree and the kit's records.
 * @returns {object} see the fields below; `language` is the project's review language
 */
export function pageModel(env, { taskId, now = new Date() }) {
  const task = loadTasks(env).get(taskId);
  if (!task) throw usageError(`task ${taskId} has not been started`);
  const project = findProject(loadConfig(env), task.project_id);
  if (!project) throw usageError(`project ${task.project_id} is not registered`);
  const marker = readWorktreeMarker(env, project.id, taskId);
  if (marker?.merged || (!marker && task.merged_at)) throw ruleError(`task ${taskId} is merged already; the page is for a commit that waits for a person`);
  if (!marker || !existsSync(marker.path)) throw ruleError(`task ${taskId} has no worktree; the page is written from the commit its branch is at`);
  const root = project.root;
  const wt = marker.path;
  const integration = integrationBranch(root, project);
  const base = git(['rev-parse', `refs/heads/${integration}`], { cwd: root, env });
  const head = headSha(wt, env);
  const data = (...parts) => dataPath(env, ...parts);

  // The brief, the risk and the rule, read as wt finish reads them.
  let brief = null;
  let briefProblem = null;
  try {
    brief = taskBrief(env, { repo: root, ref: base, task })?.brief ?? null;
  } catch (err) {
    briefProblem = err.message;
  }
  const changed = changedPaths(wt, env, { base, head });
  const minimum = pathMinimum(loadRiskPaths(root), changed);
  const effective = higherRisk(task.risk, minimum.risk);
  const gates = loadGateConfig(root);
  const profile = task.profile ? loadProfiles(root).profiles[task.profile] : undefined;
  const rule = mergeRule(gates, effective, profile?.verifiers[effective]);
  // Reviews count for the change, as wt finish counts them: a rebase gives it another commit.
  const change = changeId(wt, env, { base, head });
  const ofChange = (run) => run.sha === head || (Boolean(change) && run.change_id === change);
  const reviews = rule ? reviewStatus(task.verifications, head, rule.reviews, change) : null;
  // What a passing review by a person would still leave owed. It overrules a failed review and
  // counts as one review; it does not stand for a review the rule asks of an agent.
  const afterPass = rule ? reviewStatus([...task.verifications, { check: 'review', sha: head, result: 'pass', executor: 'human' }], head, rule.reviews, change).short : null;
  const scope = brief ? scopeCheck(brief, changed) : null;
  const accepted = humanAccepted(task.verifications, head, change);

  // What the kit has on record for this commit.
  const gate = latest(data('gates', project.id, head), head, (s) => s.finished_at)?.value ?? null;
  const evidence = latest(data('evidence', project.id, head), head, (e) => e.finished_at);
  const check = latest(data('agent-reports', project.id, head), head, (c) => c.checked_at)?.value ?? null;
  // Where a finding points: a file of this change, a file the commit has and does not change, or
  // a path the commit has not. Its line is kept only when the file has that line at this commit.
  const changedSet = new Set(changed);
  const kinds = new Map();
  const kindAt = (file) => {
    if (!kinds.has(file)) {
      const r = tryGit(['cat-file', '-t', `${head}:${file}`], { cwd: wt, env });
      kinds.set(file, r.ok ? r.stdout.trim() : null);
    }
    return kinds.get(file);
  };
  const hasLine = (file, line) => {
    const r = tryGit(['cat-file', '-p', `${head}:${file}`], { cwd: wt, env });
    return r.ok && line <= r.stdout.split(LF).length - (r.stdout.endsWith(LF) ? 1 : 0);
  };
  const placeOf = (f) => {
    if (typeof f.file !== 'string' || f.file === '') return { where: null, line: null };
    const kind = kindAt(f.file);
    // A folder is neither: the commit has it, and what it changes in it is not for the page to guess.
    const where = changedSet.has(f.file) ? 'changed' : kind === 'blob' ? 'unchanged' : kind === null ? 'absent' : null;
    return { where, line: kind === 'blob' && Number.isInteger(f.line) && f.line >= 1 && hasLine(f.file, f.line) ? f.line : null };
  };
  const reviewers = [];
  for (const run of task.review_runs.filter(ofChange)) {
    const file = data(...String(run.dir ?? '').split('/'), 'verdict.json');
    if (run.status !== 'done' || !existsSync(file)) {
      reviewers.push({ reviewer: run.reviewer, model: run.model, status: run.status, problem: run.problem ?? null });
      continue;
    }
    const { verdict, proofs, final } = JSON.parse(readFileSync(file, 'utf8'));
    const proofOf = new Map(proofs.map((p) => [p.id, p.status]));
    // Proven first, then what is to act on, then the rest: the order a person needs them in.
    const weight = (f) => (f.proven ? 0 : f.class === 'act_on' ? 1 : f.class === 'consider' ? 2 : 3);
    const findings = final.findings.map((f) => ({ ...f, ...placeOf(f), proof: f.proven_by === 'scope' ? 'scope' : (proofOf.get(f.id) ?? null) })).sort((a, b) => weight(a) - weight(b));
    reviewers.push({ reviewer: run.reviewer, model: run.model, status: 'done', decision: final.decision, summary: verdict.summary, criteria: verdict.criteria, findings });
  }

  // The diff: files a risk rule names first (highest risk first), then files a finding names, then by kind.
  const namedBy = new Map();
  for (const r of reviewers) {
    for (const f of r.findings ?? []) if (f.where === 'changed') namedBy.set(f.file, [...(namedBy.get(f.file) ?? []), { reviewer: r.reviewer, id: f.id, class: f.class, proven: Boolean(f.proven) }]);
  }
  const riskOf = new Map();
  for (const match of minimum.matches) if (!riskOf.has(match.path) || RISKS.indexOf(match.risk) > RISKS.indexOf(riskOf.get(match.path).risk)) riskOf.set(match.path, match);
  const outside = new Map((scope?.outside ?? []).map((o) => [o.path, o]));
  let budget = MAX_TOTAL_LINES;
  const files = filesOfDiff(git(['diff', '--no-color', '-M', `${base}...${head}`], { cwd: wt, env }))
    .map((f) => ({ ...f, kind: kindOf(f.path), risk: riskOf.get(f.path) ?? null, outside: outside.get(f.path) ?? null, findings: namedBy.get(f.path) ?? [] }))
    .sort((a, b) => {
      const rank = (f) => (f.outside ? -1 : f.risk ? RISKS.length - RISKS.indexOf(f.risk.risk) : f.findings.length ? RISKS.length + 0.5 : RISKS.length + 1 + KIND_ORDER.indexOf(f.kind));
      return rank(a) - rank(b) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    })
    .map((f) => {
      const shown = f.lines.slice(0, Math.max(0, Math.min(MAX_FILE_LINES, budget)));
      budget -= shown.length;
      return { ...f, lines: shown.map((line) => (line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)} …` : line)), cut: f.lines.length - shown.length };
    });

  // What was not checked: only what the records say for certain.
  const gaps = [];
  const risky = [...riskOf.values()].filter((m) => m.risk !== 'low');
  if (risky.length > 0 && !changed.some((file) => kindOf(file) === 'test')) gaps.push({ kind: 'risk_without_test', items: risky.map((m) => m.path) });
  const report = check?.report ?? null;
  const open = Array.isArray(report?.acceptance) ? report.acceptance.filter((a) => a?.status === 'not_met' || a?.status === 'not_verified') : [];
  if (open.length) gaps.push({ kind: 'criteria_open', items: open.map((a) => `${a.id}: ${a.status}`) });
  if (check?.issues?.length) gaps.push({ kind: 'report_disagrees', items: check.issues.map((i) => `${ISSUE_KINDS[i.kind] ?? i.kind}${i.detail ? `: ${i.detail}` : ''}`) });
  const unrecorded = (check?.notes ?? []).filter((n) => n.kind === 'check_unverified');
  if (unrecorded.length) gaps.push({ kind: 'claims_unrecorded', items: unrecorded.map((n) => n.detail) });
  if (!check) gaps.push({ kind: 'no_report_checked', items: [] });
  if (!gate) gaps.push({ kind: 'no_gate', items: [] });
  if (existsSync(path.join(root, '.asdk', 'verify.json')) && !evidence) gaps.push({ kind: 'no_verification', items: [] });
  if (!isClean(wt, env)) gaps.push({ kind: 'uncommitted', items: [] });
  const ahead = Number(tryGit(['rev-list', '--count', `${head}..refs/heads/${integration}`], { cwd: root, env }).stdout || 0);
  if (ahead > 0) gaps.push({ kind: 'behind', items: [String(ahead)] });
  if (briefProblem) gaps.push({ kind: 'brief_unreadable', items: [briefProblem] });
  else if (!brief) gaps.push({ kind: 'no_brief', items: [] });

  // Why wt finish would not merge this commit now.
  const stops = [];
  if (!gate || gate.result !== 'pass') stops.push({ kind: 'gate' });
  if (scope?.outside.length && !accepted) stops.push({ kind: 'scope', count: scope.outside.length });
  if (reviews?.blocked) stops.push({ kind: 'review_failed' });
  else if (reviews && reviews.missing.length) stops.push({ kind: 'reviews_missing', short: reviews.short });

  return {
    language: loadReviewConfig(root).language,
    generated_at: now.toISOString(),
    task: { id: taskId, title: task.title ?? brief?.title ?? null, type: task.type, project: project.id },
    head,
    change,
    base,
    integration,
    stops,
    after_pass: afterPass,
    risk: { declared: task.risk, effective, matches: [...riskOf.values()] },
    rule: rule ? { gate: rule.gate, reviews: rule.reviews, from_profile: rule.from_profile, passes: reviews.passes } : null,
    gaps,
    reviewers,
    files,
    size: changeSize(wt, env, { base, head }),
    gate: gate ? { name: gate.gate, result: gate.result, steps: gate.steps, finished_at: gate.finished_at } : null,
    evidence: evidence ? { result: evidence.value.result, scenarios: evidence.value.scenarios.map((s) => ({ name: s.name, result: s.result, criteria: s.criteria ?? [] })), finished_at: evidence.value.finished_at } : null,
    scope: scope ? { changed: scope.changed, outside: scope.outside, accepted } : null,
    check: check ? { verdict: check.verdict, status: check.status ?? null, issues: check.issues ?? [], notes: check.notes ?? [] } : null,
    report: report ? { summary: report.summary ?? null, status: report.status ?? null, acceptance: Array.isArray(report.acceptance) ? report.acceptance : [] } : null,
    criteria: brief ? brief.acceptance_criteria : [],
    course: { ...courseOf(task), gate_runs: task.gate_runs.length },
  };
}

/** Writes the page of a task's commit beside its reviews; returns where it is. */
export function writeReviewPage(env, { taskId, now = new Date() }) {
  const model = pageModel(env, { taskId, now });
  const file = dataPath(env, 'reviews', model.task.project, taskId, `${model.head.slice(0, 12)}-page.html`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, renderPage(model) + LF);
  return { file, model };
}
