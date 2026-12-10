// One git worktree per task, branched from the integration branch.
//
//   wt new     create <worktree root>/<project>/<TASK-ID> on a new task branch
//   wt finish  rebase onto the latest integration branch, run the gate there,
//              merge with --no-ff, remove the worktree and the branch
//   wt list    the worktrees there are, and what is left of the merged ones
//
// The gate runs on the rebased commit, and the merge only happens while the
// integration branch is still an ancestor of that commit, so the merged tree is
// exactly the tree the gate verified. A change that leaves the scope of the task's
// brief is not merged either, until a person has accepted that commit.
//
// The merge is what `wt finish` is for; removing the worktree is tidying up. A
// worktree that a session still has open cannot be removed on Windows, and one
// that got changes of its own after the merge must not be. Both are left, the
// command still ends well, and the worktree is removed later without anyone
// running anything again: at the next `wt new`, `wt list` or `task end`.
//
// Nothing outside the worktree is touched by the tidying: a directory link in it
// is taken out before git is asked to remove the folder, because git on Windows
// would go through it (core/dir-links.mjs).

import { copyFileSync, existsSync, mkdirSync, readdirSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { dropDirLinks } from '../../core/dir-links.mjs';
import { ruleError, usageError } from '../../core/errors.mjs';
import { git, headSha, isClean, tryGit } from '../../core/git.mjs';
import { integrationBranch, worktreeCopyFiles } from '../../core/project.mjs';
import { findProject, loadConfig, worktreeRoot } from '../../collector/lib/registry.mjs';
import { listWorktreeMarkers, readWorktreeMarker, removeWorktreeMarker, writeWorktreeMarker } from '../../collector/lib/state.mjs';
import { appendEvent, makeEvent } from '../../collector/lib/store.mjs';
import { loadTaskRecords } from '../../collector/lib/tasks.mjs';
import { taskBrief } from '../../governance/gate/brief.mjs';
import { loadGateConfig, runGate } from '../../governance/gate/gate.mjs';
import { humanAccepted, mergeRule, reviewStatus } from '../../governance/gate/policy.mjs';
import { changedPaths, higherRisk, loadRiskPaths, pathMinimum } from '../../governance/gate/risk.mjs';
import { scopeCheck } from '../../governance/gate/scope.mjs';
import { loadProfiles } from '../../governance/profiles/profiles.mjs';
import { changeId } from './change-id.mjs';
import { changeSize } from './size.mjs';

const BRANCH_PREFIX = {
  feature: 'feat',
  bugfix: 'fix',
  refactor: 'refactor',
  test: 'test',
  docs: 'docs',
  config: 'chore',
  investigation: 'spike',
};

function activeTask(env, taskId) {
  const task = loadTaskRecords(env).get(taskId);
  if (!task) throw ruleError(`task ${taskId} has not been started`);
  if (task.status === 'ended') throw ruleError(`task ${taskId} has ended`);
  return task;
}

function projectOf(env, task) {
  const config = loadConfig(env);
  const project = findProject(config, task.project_id);
  if (!project) throw usageError(`project ${task.project_id} is not registered`);
  return { config, project, integration: integrationBranch(project.root, project) };
}

/** How a worktree is removed. A test puts another in its place, since a folder in use can be removed on POSIX. */
const gitRemove = (wtPath, { cwd, env }) => tryGit(['worktree', 'remove', wtPath], { cwd, env });

/** Removes a folder that holds no file, with the empty folders in it. True when it is gone. */
function removeIfEmpty(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return !existsSync(dir);
  }
  let empty = true;
  // A link is not followed: what it points at is not this worktree's to remove.
  for (const entry of entries) if (!entry.isDirectory() || !removeIfEmpty(path.join(dir, entry.name))) empty = false;
  if (!empty) return false;
  try {
    rmdirSync(dir);
  } catch {
    return false;
  }
  return true;
}

/**
 * Deletes the branch of a merged task. `git branch -d` judges "merged" by the branch the
 * main checkout is on, and at a later try that may be another one. The marker says which
 * commit was merged and the project says into what, so that is asked instead: a branch
 * that still ends at the merged commit, with that commit in the integration branch, has
 * nothing the merge does not have.
 *
 * @returns {string | null} what is left, completing "it has ...", or null when the branch is gone
 */
function dropBranch(env, { root, branch, merged, integration }) {
  const at = { cwd: root, env };
  const tip = tryGit(['rev-parse', '--verify', '-q', `refs/heads/${branch}`], at);
  if (!tip.ok) return null;
  if (tryGit(['branch', '-q', '-d', branch], at).ok) return null;
  if (tip.stdout.trim() !== merged.head_sha) return 'a branch with commits made after the merge';
  if (!integration || !tryGit(['merge-base', '--is-ancestor', merged.head_sha, `refs/heads/${integration}`], at).ok) {
    return `a branch whose commit is not in ${integration ?? 'the integration branch'}`;
  }
  return tryGit(['branch', '-q', '-D', branch], at).ok ? null : 'a branch git could not delete';
}

/**
 * Removes the worktree and the branch of a merged task, when nothing is lost by it.
 *
 *   removed   the folder and the branch are gone
 *   waiting   the folder could not be removed (a session has it open); nothing of the task is in it
 *   kept      the folder or the branch has something the merge does not have, and is not touched;
 *             with `branch`, the folder is gone and it is the branch that was left
 *
 * git removes the files of a worktree before the folder, so a folder in use is left
 * empty and git no longer knows it: only an empty folder is ever removed here.
 *
 * git is not asked while a directory link is in what it would remove: on Windows it
 * goes through the link and empties what the link points at (core/dir-links.mjs).
 *
 * @returns {{ state: 'removed' | 'waiting' | 'kept', detail?: string, branch?: string }}
 */
function cleanUp(env, { root, marker, integration, remove = gitRemove, dropLinks = dropDirLinks }) {
  const { path: wtPath, branch } = marker;
  if (existsSync(path.join(wtPath, '.git'))) {
    const status = tryGit(['status', '--porcelain'], { cwd: wtPath, env });
    if (!status.ok) return { state: 'kept', detail: 'git cannot read the folder' };
    if (status.stdout.trim() !== '') return { state: 'kept', detail: 'changes that are not committed' };
    if (headSha(wtPath, env) !== marker.merged.head_sha) return { state: 'kept', detail: 'commits made after the merge' };
    // A link that is still there may be gone at the next try; a folder that cannot be read is not git's to judge.
    const links = dropLinks(wtPath, env);
    if (!links.ok) return { state: 'waiting', detail: links.detail };
    remove(wtPath, { cwd: root, env });
    if (existsSync(path.join(wtPath, '.git'))) return { state: 'waiting' };
  }
  // git has let go of the worktree, so the branch can go, whatever is left of the folder.
  tryGit(['worktree', 'prune'], { cwd: root, env });
  const branchLeft = dropBranch(env, { root, branch, merged: marker.merged, integration });
  if (existsSync(wtPath) && !removeIfEmpty(wtPath)) {
    const files = readdirSync(wtPath, { recursive: true, withFileTypes: true }).some((entry) => !entry.isDirectory());
    return files ? { state: 'kept', detail: 'files that are not of the merged commit' } : { state: 'waiting' };
  }
  // A branch that stays is said, not passed over: the marker stays with it, and every later try asks again.
  return branchLeft ? { state: 'kept', detail: branchLeft, branch } : { state: 'removed' };
}

/** Tidies up after a merge, keeps the marker to what is so, and records what became of the worktree when that is news. */
function settle(env, { root, marker, integration, remove, dropLinks, now }) {
  const cleanup = cleanUp(env, { root, marker, integration, remove, dropLinks });
  if (cleanup.state === 'removed') removeWorktreeMarker(env, marker.project_id, marker.slot);
  else if (marker.cleanup !== cleanup.state) writeWorktreeMarker(env, { ...marker, cleanup: cleanup.state });
  if (marker.cleanup !== cleanup.state) {
    appendEvent(env, makeEvent({ source: 'orchestrator', event: 'wt.cleanup', project_id: marker.project_id, task_id: marker.task_id, worktree: marker.slot, data: { state: cleanup.state } }, now));
  }
  return cleanup;
}

/**
 * Tries again to remove the worktrees of merged tasks that were left. Says nothing and
 * never fails: it runs on the way to something else.
 * @returns {Array<{ task_id: string, project_id: string, state: string, detail?: string }>}
 */
export function sweepWorktrees(env, { projectId = null, now } = {}) {
  const swept = [];
  let config = null;
  for (const marker of listWorktreeMarkers(env)) {
    if (!marker.merged || (projectId && marker.project_id !== projectId)) continue;
    try {
      config ??= loadConfig(env);
      const project = findProject(config, marker.project_id);
      if (!project) continue;
      swept.push({ task_id: marker.task_id, project_id: marker.project_id, ...settle(env, { root: project.root, marker, integration: integrationBranch(project.root, project), now }) });
    } catch {
      // The next sweep tries again.
    }
  }
  return swept;
}

/**
 * The worktrees there are, after one more try to remove what is left of the merged ones.
 * @returns {Array<{ task_id: string, project_id: string, branch: string, path: string, state: 'open' | 'waiting' | 'kept', detail?: string }>}
 */
export function listWorktrees(env, { projectId = null, now } = {}) {
  const left = new Map(sweepWorktrees(env, { projectId, now }).map((s) => [`${s.project_id}/${s.task_id}`, s]));
  return listWorktreeMarkers(env)
    .filter((m) => !projectId || m.project_id === projectId)
    .map((m) => {
      const settled = left.get(`${m.project_id}/${m.task_id}`);
      return { task_id: m.task_id, project_id: m.project_id, branch: m.branch, path: m.path, state: m.merged ? (settled?.state ?? m.cleanup) : 'open', ...(settled?.detail ? { detail: settled.detail } : {}) };
    });
}

export function slugify(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

export function newWorktree(env, { taskId, slug, now }) {
  const task = activeTask(env, taskId);
  const { config, project, integration } = projectOf(env, task);
  sweepWorktrees(env, { projectId: project.id, now });
  if (readWorktreeMarker(env, project.id, taskId)) throw ruleError(`task ${taskId} already has a worktree`);

  const root = project.root;
  if (!tryGit(['rev-parse', '--verify', '-q', `refs/heads/${integration}`], { cwd: root, env }).ok) {
    throw usageError(`the integration branch "${integration}" does not exist in ${root}`);
  }
  const suffix = slugify(slug);
  const branch = `${BRANCH_PREFIX[task.type] ?? 'task'}/${taskId}${suffix ? `-${suffix}` : ''}`;
  if (tryGit(['rev-parse', '--verify', '-q', `refs/heads/${branch}`], { cwd: root, env }).ok) throw ruleError(`branch ${branch} already exists`);

  // Short, predictable paths: Windows tools still trip over long ones.
  const wtPath = path.join(worktreeRoot(env, config), project.id, taskId);
  if (existsSync(wtPath)) throw ruleError(`${wtPath} already exists`);
  mkdirSync(path.dirname(wtPath), { recursive: true });
  const baseSha = git(['rev-parse', `refs/heads/${integration}`], { cwd: root, env });
  git(['worktree', 'add', '-q', '-b', branch, wtPath, integration], { cwd: root, env });

  // Untracked local files (for example hook settings) do not follow a new
  // worktree; copy only the ones the project lists explicitly.
  const copied = [];
  for (const rel of worktreeCopyFiles(root, project)) {
    const from = path.join(root, rel);
    const to = path.join(wtPath, rel);
    if (existsSync(from) && !existsSync(to)) {
      mkdirSync(path.dirname(to), { recursive: true });
      copyFileSync(from, to);
      copied.push(rel);
    }
  }

  writeWorktreeMarker(env, { task_id: taskId, project_id: project.id, slot: taskId, path: wtPath, branch, integration });
  appendEvent(
    env,
    makeEvent(
      {
        source: 'orchestrator',
        event: 'wt.new',
        project_id: project.id,
        task_id: taskId,
        worktree: taskId,
        data: { branch, base_branch: integration, base_sha: baseSha, copied_files: copied.length },
      },
      now,
    ),
  );
  return { path: wtPath, branch, slot: taskId, copied };
}

/**
 * Rebases the task branch, runs the gate on the rebased commit and merges it when
 * everything the merge policy asks for that commit's effective risk is there.
 *
 * The policy, gates and risk rules are read from the main checkout, which must be
 * on the integration branch: a branch cannot loosen the rules it is judged by. The
 * task's brief is read from the integration branch for the same reason: every changed
 * file must be inside its scope, or a person must have accepted that exact commit.
 * A task without a brief there is judged by the brief recorded for it (`asdk flow brief`);
 * one with neither has no scope to check (`scope: null`).
 *
 * After the merge the worktree and the branch are removed when that loses nothing
 * (`cleanup`); a task that is merged already is not gated again (`already`), whether
 * it has ended or not.
 *
 * @returns {{ merged: boolean, already?: boolean, reason?: 'gate' | 'scope' | 'reviews', gate?: object, risk?: object, rule?: object | null,
 *             scope?: object | null, scope_accepted?: boolean, reviews?: object, head_sha?: string, merge_sha?: string,
 *             cleanup?: { state: 'removed' | 'waiting' | 'kept', detail?: string }, path?: string }}
 */
export function finishWorktree(env, { taskId, gate: requested, now, remove, dropLinks, measure = changeSize }) {
  const record = loadTaskRecords(env).get(taskId);
  if (!record) throw ruleError(`task ${taskId} has not been started`);
  const { project, integration } = projectOf(env, record);
  const marker = readWorktreeMarker(env, project.id, taskId);
  if (marker?.merged) {
    return { merged: true, already: true, ...marker.merged, path: marker.path, cleanup: settle(env, { root: project.root, marker, integration, remove, dropLinks, now }) };
  }
  const task = activeTask(env, taskId);
  if (!marker || !existsSync(marker.path)) throw ruleError(`task ${taskId} has no worktree`);
  const { path: wtPath, branch } = marker;
  const root = project.root;

  if (!isClean(wtPath, env)) throw ruleError(`the worktree has uncommitted changes; commit or discard them first (${wtPath})`);
  const ahead = Number(git(['rev-list', '--count', `${integration}..${branch}`], { cwd: root, env }));
  if (ahead === 0) throw ruleError(`branch ${branch} has no commits to merge`);
  if (git(['branch', '--show-current'], { cwd: root, env }) !== integration) {
    throw ruleError(`the main checkout must be on ${integration} to merge (${root})`);
  }
  if (!isClean(root, env)) throw ruleError(`the main checkout has uncommitted changes (${root})`);

  const rebase = tryGit(['rebase', '-q', integration], { cwd: wtPath, env });
  if (!rebase.ok) {
    tryGit(['rebase', '--abort'], { cwd: wtPath, env });
    // On record, so that a stop for a conflict is not taken for a version that was sent back: nothing was judged.
    appendEvent(env, makeEvent({ source: 'orchestrator', event: 'wt.refused', project_id: project.id, task_id: taskId, worktree: taskId, data: { reason: 'conflict', head_sha: headSha(wtPath, env) } }, now));
    throw ruleError(`rebasing ${branch} onto ${integration} hit conflicts; the rebase was aborted. Resolve them in ${wtPath} and run wt finish again`);
  }
  const verified = headSha(wtPath, env);

  // Effective risk of the rebased branch, by the integration branch's rules.
  const base = git(['rev-parse', `refs/heads/${integration}`], { cwd: root, env });
  const changed = changedPaths(wtPath, env, { base, head: verified });
  // The rebase gave the change a new commit if the integration branch had moved. Its id says it is the same change.
  const change = changeId(wtPath, env, { base, head: verified }) ?? undefined;
  const minimum = pathMinimum(loadRiskPaths(root), changed).risk;
  const effective = higherRisk(task.risk, minimum);
  // Review counts set to "profile" follow the task's plan profile (ADR-0008).
  const profile = task.profile ? loadProfiles(root).profiles[task.profile] : undefined;
  const rule = mergeRule(loadGateConfig(root), effective, profile?.verifiers[effective]);
  if (rule && requested && requested !== rule.gate) {
    throw ruleError(`the merge policy requires gate ${rule.gate} for ${effective} risk; --gate ${requested} cannot replace it`);
  }
  const gate = rule?.gate ?? requested ?? 'G1';
  // The scope of the brief as the integration branch has it: a branch cannot widen its own.
  // Without one there, the brief recorded for the task: its text is in the kit's data, where no branch reaches it.
  const brief = taskBrief(env, { repo: root, ref: base, task: record });
  const scope = brief ? scopeCheck(brief.brief, changed) : null;

  const run = runGate(env, { gate, cwd: wtPath, taskId, record: true, rulesFrom: root, now: now ? () => now : undefined });
  const outcome = { gate: run, risk: run.summary.risk, rule, profile: task.profile ?? null, head_sha: verified, change_id: change ?? null, scope, brief_from: brief?.from ?? null };
  // Why a commit was not merged is on record each time: how often a change was sent back,
  // and how often and how long a person was waited for, are counted from these.
  const refused = (reason, more = {}) => {
    appendEvent(env, makeEvent({ source: 'orchestrator', event: 'wt.refused', project_id: project.id, task_id: taskId, worktree: taskId, data: { reason, head_sha: verified, change_id: change, gate, ...more } }, now));
    return { merged: false, reason, ...outcome };
  };
  if (run.summary.result !== 'pass') return refused('gate');
  const verifications = loadTaskRecords(env).get(taskId).verifications;
  const outside = scope?.outside.length ?? 0;
  if (outside > 0) {
    if (!humanAccepted(verifications, verified, change)) return refused('scope', { outside_scope: outside });
    outcome.scope_accepted = true;
  }
  if (rule) {
    // A review recorded with the id of its change counts for this commit when it carries that change.
    const reviews = reviewStatus(verifications, verified, rule.reviews, change);
    // `blocked`: a review of this change failed. Otherwise a review is still missing.
    if (!reviews.ok) return { ...refused('reviews', { blocked: reviews.blocked }), reviews };
  }

  if (!tryGit(['merge-base', '--is-ancestor', integration, verified], { cwd: root, env }).ok) {
    throw ruleError(`${integration} moved after the gate ran; run wt finish again so the gate checks the merge result`);
  }
  const merge = tryGit(['merge', '--no-ff', '-q', '-m', `Merge ${branch} (${taskId})`, verified], { cwd: root, env });
  if (!merge.ok) {
    tryGit(['merge', '--abort'], { cwd: root, env });
    throw ruleError(`merging into ${integration} failed: ${merge.stderr.trim()}`);
  }
  const mergeSha = headSha(root, env);

  // The merge is recorded before anything is tidied up: what follows may not succeed.
  const mergedMarker = { ...marker, merged: { head_sha: verified, merge_sha: mergeSha } };
  writeWorktreeMarker(env, mergedMarker);
  // The size is a count for later. One that cannot be made is left out: the merge is on record whatever a count does.
  let size = {};
  try {
    size = measure(root, env, { base, head: verified });
  } catch {
    // no size: the report leaves its columns empty for this task
  }
  appendEvent(
    env,
    makeEvent(
      {
        source: 'orchestrator',
        event: 'wt.finish',
        project_id: project.id,
        task_id: taskId,
        worktree: taskId,
        data: { branch, gate, risk: run.summary.risk.effective, head_sha: verified, change_id: change, merge_sha: mergeSha, integration, scope_checked: scope !== null, outside_scope: outside, ...size },
      },
      now,
    ),
  );
  return { merged: true, ...outcome, merge_sha: mergeSha, path: wtPath, cleanup: settle(env, { root, marker: mergedMarker, integration, remove, dropLinks, now }) };
}
