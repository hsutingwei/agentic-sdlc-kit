import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSandbox, git, makeDemoRepo, runAsdk } from '../../test/helpers/sandbox.mjs';
import { tryGit } from '../../core/git.mjs';
import { ensureRegistered, loadConfig, registerProject, resolveProject } from '../../collector/lib/registry.mjs';
import { readWorktreeMarker } from '../../collector/lib/state.mjs';
import { readEvents } from '../../collector/lib/store.mjs';
import { endTask, loadTasks, startTask, verifyTask } from '../../collector/lib/tasks.mjs';
import { checkTaskReport } from '../lib/report-check.mjs';
import { finishWorktree, listWorktrees, newWorktree, slugify, sweepWorktrees } from '../lib/worktree.mjs';

const LOCAL = path.join('.claude', 'settings.local.json');

function setup(t, label, risk = 'low') {
  const sb = createSandbox(t, label);
  const root = makeDemoRepo(sb, sb.join('示範 專案'));
  mkdirSync(path.join(root, '.claude'), { recursive: true });
  writeFileSync(path.join(root, LOCAL), '{"hooks":{}}\n'); // ignored by the demo's .gitignore
  registerProject(sb.env, { id: 'demo-api', root, copyFiles: [LOCAL.split(path.sep).join('/')] });
  startTask(sb.env, { taskId: 'DEMO-001', cwd: root, type: 'feature', risk });
  return { sb, root };
}

function commitIn(sb, dir, rel, content, message = 'feat: change') {
  const file = path.join(dir, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  git(sb, dir, 'add', '.');
  git(sb, dir, 'commit', '-q', '-m', message);
}

test('slugify keeps branch names short and safe', () => {
  assert.equal(slugify('Due Date: overdue filter!'), 'due-date-overdue-filter');
  assert.equal(slugify('到期日'), '');
  assert.equal(slugify('x'.repeat(60)).length, 40);
});

test('wt new creates a short-path worktree on a task branch and copies listed local files', (t) => {
  const { sb, root } = setup(t, 'wt-new');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001', slug: 'Due date' });
  assert.equal(wt.path, path.join(sb.home, 'wt', 'demo-api', 'DEMO-001'));
  assert.equal(wt.branch, 'feat/DEMO-001-due-date');
  assert.equal(git(sb, wt.path, 'branch', '--show-current').trim(), 'feat/DEMO-001-due-date');
  assert.equal(readFileSync(path.join(wt.path, LOCAL), 'utf8'), '{"hooks":{}}\n');
  assert.deepEqual(resolveProject(wt.path, { env: sb.env }).worktree, 'DEMO-001');
  assert.equal(readWorktreeMarker(sb.env, 'demo-api', 'DEMO-001').branch, wt.branch);
  assert.equal(loadTasks(sb.env).get('DEMO-001').branch, wt.branch);
  assert.throws(() => newWorktree(sb.env, { taskId: 'DEMO-001' }), /already has a worktree/);
  assert.throws(() => newWorktree(sb.env, { taskId: 'DEMO-404' }), /has not been started/);
  assert.equal(git(sb, root, 'branch', '--show-current').trim(), 'dev');
});

test('wt finish refuses dirty trees and empty branches', (t) => {
  const { sb } = setup(t, 'wt-guards');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.throws(() => finishWorktree(sb.env, { taskId: 'DEMO-001' }), /no commits to merge/);
  writeFileSync(path.join(wt.path, 'src', 'extra.mjs'), 'export const x = 1;\n');
  assert.throws(() => finishWorktree(sb.env, { taskId: 'DEMO-001' }), /uncommitted changes/);
});

test('wt finish rebases, gates the rebased commit, merges --no-ff and cleans up', (t) => {
  const { sb, root } = setup(t, 'wt-finish');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001', slug: 'due-date' });
  commitIn(sb, wt.path, 'src/due.mjs', 'export const isOverdue = (d, today) => d < today;\n', 'feat: add isOverdue');
  const original = git(sb, wt.path, 'rev-parse', 'HEAD').trim();
  commitIn(sb, root, 'docs/notes.md', '# notes\n', 'docs: notes on dev'); // dev moves on meanwhile

  const result = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.equal(result.merged, true);
  assert.notEqual(result.head_sha, original, 'the gate must check the rebased commit');
  assert.equal(git(sb, root, 'rev-parse', 'HEAD^2').trim(), result.head_sha);
  assert.equal(git(sb, root, 'log', '-1', '--format=%s').trim(), 'Merge feat/DEMO-001-due-date (DEMO-001)');
  assert.equal(git(sb, root, 'rev-parse', `${result.merge_sha}^{tree}`).trim(), git(sb, root, 'rev-parse', `${result.head_sha}^{tree}`).trim());
  assert.equal(existsSync(wt.path), false);
  assert.equal(git(sb, root, 'branch', '--list', 'feat/*').trim(), '');
  assert.equal(readWorktreeMarker(sb.env, 'demo-api', 'DEMO-001'), null);
  const [v] = loadTasks(sb.env).get('DEMO-001').verifications;
  assert.deepEqual([v.result, v.sha, v.gate], ['pass', result.head_sha, 'G1']);
});

test('a failing gate keeps the worktree and does not merge', (t) => {
  const { sb, root } = setup(t, 'wt-gatefail');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'test/unit/broken.test.mjs', "import { test } from 'node:test';\ntest('x', () => { throw new Error('no'); });\n");
  const devBefore = git(sb, root, 'rev-parse', 'dev').trim();
  const result = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.equal(result.merged, false);
  assert.equal(result.gate.summary.result, 'fail');
  assert.equal(git(sb, root, 'rev-parse', 'dev').trim(), devBefore);
  assert.ok(existsSync(wt.path));
  assert.equal(loadTasks(sb.env).get('DEMO-001').verifications[0].result, 'fail');
});

test('a rebase conflict is aborted and reported', (t) => {
  const { sb, root } = setup(t, 'wt-conflict');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'README.md', 'branch version\n');
  commitIn(sb, root, 'README.md', 'dev version\n');
  assert.throws(() => finishWorktree(sb.env, { taskId: 'DEMO-001' }), /hit conflicts; the rebase was aborted/);
  assert.equal(git(sb, wt.path, 'status', '--porcelain').trim(), '');
  // The stop is on record with its reason, on the commit the branch is still at: it is not a version sent back.
  assert.deepEqual(eventsOf(sb, 'wt.refused').map((e) => e.data), [{ reason: 'conflict', head_sha: git(sb, wt.path, 'rev-parse', 'HEAD').trim() }]);
  const row = JSON.parse(runAsdk(sb, ['report', '--json'], { cwd: root }).stdout).rows[0];
  assert.deepEqual([row.conflicts, row.sent_back, row.asked_person], [1, 0, 0]);
  assert.equal(readFileSync(path.join(wt.path, 'README.md'), 'utf8'), 'branch version\n');
});

test('the main checkout must be on dev and clean to merge', (t) => {
  const { sb, root } = setup(t, 'wt-root');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/a.mjs', 'export const a = 1;\n');
  git(sb, root, 'switch', '-q', 'main');
  assert.throws(() => finishWorktree(sb.env, { taskId: 'DEMO-001' }), /must be on dev/);
});

test('asdk wt new and wt finish', (t) => {
  const { sb, root } = setup(t, 'wt-cli');
  const created = runAsdk(sb, ['wt', 'new', 'DEMO-001', '--slug', 'due-date', '--json'], { cwd: root });
  assert.equal(created.status, 0, created.stderr);
  const wt = JSON.parse(created.stdout);
  commitIn(sb, wt.path, 'src/a.mjs', 'export const a = 1;\n');
  const finished = runAsdk(sb, ['wt', 'finish', 'DEMO-001'], { cwd: root });
  assert.equal(finished.status, 0, finished.stdout + finished.stderr);
  assert.match(finished.stdout, /result: pass/);
  assert.match(finished.stdout, /merged [0-9a-f]{12} as [0-9a-f]{12}/);
  assert.equal(runAsdk(sb, ['wt', 'finish', 'DEMO-001'], { cwd: root }).status, 1);
});

test('high risk needs an agent and a human review of the exact commit', (t) => {
  const { sb, root } = setup(t, 'wt-high', 'high'); // declared high; the change stays inside the brief's scope
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/due.mjs', 'export const isOverdue = (d, today) => d < today;\n', 'feat: add isOverdue');

  const first = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual([first.merged, first.reason, first.risk.effective, first.gate.summary.gate], [false, 'reviews', 'high', 'G2']);
  assert.deepEqual(first.reviews.missing, ['1 agent review(s)', '1 human review(s)']);
  const sha = first.head_sha;

  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'agent', sha });
  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'fail', executor: 'agent', sha });
  const blocked = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual([blocked.merged, blocked.reviews.blocked], [false, true]);

  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'human', sha });
  const done = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.equal(done.merged, true);
  assert.equal(done.head_sha, sha, 'the reviewed commit is the merged one');
  assert.equal(git(sb, root, 'rev-parse', 'HEAD^2').trim(), sha);
});

test('a branch cannot loosen the rules it is judged by, and --gate cannot replace the policy gate', (t) => {
  const { sb } = setup(t, 'wt-rules');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  const gatesFile = path.join(wt.path, '.asdk', 'gates.json');
  const weakened = JSON.parse(readFileSync(gatesFile, 'utf8'));
  for (const risk of ['medium', 'high', 'critical']) weakened.merge_policy[risk] = { gate: 'G1' };
  commitIn(sb, wt.path, '.asdk/gates.json', JSON.stringify(weakened, null, 2), 'chore: relax the merge policy');

  const result = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual([result.merged, result.risk.effective, result.gate.summary.gate], [false, 'high', 'G2']);
  assert.throws(() => finishWorktree(sb.env, { taskId: 'DEMO-001', gate: 'G1' }), /requires gate G2 for high risk/);
});

test('asdk wt finish explains which reviews are missing', (t) => {
  const { sb, root } = setup(t, 'wt-cli-review');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/server.mjs', `${readFileSync(path.join(wt.path, 'src', 'server.mjs'), 'utf8')}// note\n`);
  const r = runAsdk(sb, ['wt', 'finish', 'DEMO-001'], { cwd: root });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /not merged: medium risk needs 1 review\(s\) by an agent or a human of [0-9a-f]{12} \(task without a profile: 1 verifier\)\./);
  assert.match(r.stdout, /asdk task verify DEMO-001 --check review --result pass\|fail --executor agent\|human --sha [0-9a-f]{40}/);
});

test('review counts set to "profile" follow the task profile', (t) => {
  const { sb, root } = setup(t, 'wt-profile');
  startTask(sb.env, { taskId: 'DEMO-002', cwd: root, type: 'feature', risk: 'medium', profile: 'ultra' });
  const wt = newWorktree(sb.env, { taskId: 'DEMO-002' });
  commitIn(sb, wt.path, 'src/a.mjs', 'export const a = 1;\n');
  const first = finishWorktree(sb.env, { taskId: 'DEMO-002' });
  assert.deepEqual([first.reason, first.profile, first.rule.reviews.any], ['reviews', 'ultra', 2]);
  verifyTask(sb.env, { taskId: 'DEMO-002', check: 'review', result: 'pass', executor: 'agent', sha: first.head_sha });
  assert.deepEqual(finishWorktree(sb.env, { taskId: 'DEMO-002' }).reviews.missing, ['1 review(s) by an agent or a human']);
  verifyTask(sb.env, { taskId: 'DEMO-002', check: 'review', result: 'pass', executor: 'agent', sha: first.head_sha });
  const r = runAsdk(sb, ['wt', 'finish', 'DEMO-002'], { cwd: root });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /merged /);
});

test('a change outside the brief\'s scope is not merged, whatever the risk, until a person accepts that commit', (t) => {
  const { sb, root } = setup(t, 'wt-scope');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/due.mjs', 'export const isOverdue = (d, today) => d < today;\n', 'feat: add isOverdue');
  commitIn(sb, wt.path, '說明 筆記.md', '# notes\n', 'docs: notes nobody asked for');

  const first = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual([first.merged, first.reason, first.risk.effective, first.gate.summary.result], [false, 'scope', 'low', 'pass']);
  assert.deepEqual(first.scope.outside, [{ path: '說明 筆記.md', reason: 'not_allowed' }]);
  assert.equal(first.scope.changed, 2);
  assert.equal(existsSync(wt.path), true, 'the worktree stays');
  const sha = first.head_sha;

  // An agent's review does not clear it, nor does a person's failing one.
  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'agent', sha });
  assert.equal(finishWorktree(sb.env, { taskId: 'DEMO-001' }).reason, 'scope');
  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'human', sha });
  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'fail', executor: 'human', sha });
  assert.equal(finishWorktree(sb.env, { taskId: 'DEMO-001' }).reason, 'scope', 'the latest review by a person decides');

  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'human', sha });
  const done = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual([done.merged, done.scope_accepted, done.head_sha], [true, true, sha]);
  assert.equal(existsSync(path.join(root, '說明 筆記.md')), true);
  const finish = readEvents(sb.env).events.find((e) => e.event === 'wt.finish');
  assert.deepEqual([finish.data.scope_checked, finish.data.outside_scope], [true, 1]);
});

test('the scope is the integration branch\'s: a branch cannot widen its own brief, and a deleted file counts', (t) => {
  const { sb } = setup(t, 'wt-scope-brief');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  const briefFile = path.join(wt.path, 'briefs', 'DEMO-001.json');
  const widened = JSON.parse(readFileSync(briefFile, 'utf8'));
  widened.scope = { allowed_paths: ['**'], forbidden_paths: [] };
  commitIn(sb, wt.path, 'briefs/DEMO-001.json', JSON.stringify(widened, null, 2), 'chore: widen the scope');
  git(sb, wt.path, 'rm', '-q', 'README.md');
  git(sb, wt.path, 'commit', '-q', '-m', 'docs: drop the readme');

  const result = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual([result.merged, result.reason], [false, 'scope']);
  assert.deepEqual(result.scope.outside, [
    { path: 'README.md', reason: 'not_allowed' },
    { path: 'briefs/DEMO-001.json', reason: 'forbidden', glob: 'briefs/**' },
  ]);
});

test('a task without a brief on the integration branch has no scope to check; a damaged brief there stops the merge', (t) => {
  const { sb, root } = setup(t, 'wt-scope-none');
  startTask(sb.env, { taskId: 'DEMO-002', cwd: root, type: 'docs', risk: 'low' });
  const wt = newWorktree(sb.env, { taskId: 'DEMO-002' });
  // A brief the branch brings itself is not the integration branch's, so it sets no scope.
  const own = JSON.parse(readFileSync(path.join(root, 'briefs', 'DEMO-001.json'), 'utf8'));
  commitIn(sb, wt.path, 'briefs/DEMO-002.json', JSON.stringify({ ...own, task_id: 'DEMO-002' }, null, 2), 'chore: a brief of its own');
  commitIn(sb, wt.path, 'docs/notes.md', '# notes\n', 'docs: notes');
  const r = runAsdk(sb, ['wt', 'finish', 'DEMO-002'], { cwd: root });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /scope not checked: the integration branch has no briefs\/DEMO-002\.json/);
  assert.match(r.stdout, /merged [0-9a-f]{12} as [0-9a-f]{12}/);
  const finish = readEvents(sb.env).events.find((e) => e.event === 'wt.finish');
  assert.deepEqual([finish.data.scope_checked, finish.data.outside_scope], [false, 0]);

  commitIn(sb, root, 'briefs/DEMO-001.json', '{ not json', 'chore: damage the brief');
  const wt1 = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt1.path, 'src/due.mjs', 'export const x = 1;\n');
  assert.throws(() => finishWorktree(sb.env, { taskId: 'DEMO-001' }), /briefs\/DEMO-001\.json is not valid JSON/);
  assert.equal(existsSync(wt1.path), true);
});

test('asdk wt finish names the files outside the scope and how a person accepts them', (t) => {
  const { sb, root } = setup(t, 'wt-cli-scope');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'briefs/extra.json', '{}\n', 'chore: another brief');
  commitIn(sb, wt.path, 'docs/說明 筆記.md', '# notes\n', 'docs: notes');
  const blocked = runAsdk(sb, ['wt', 'finish', 'DEMO-001'], { cwd: root });
  assert.equal(blocked.status, 1, blocked.stdout + blocked.stderr);
  assert.match(blocked.stdout, /not merged: 2 changed file\(s\) are outside the scope of briefs\/DEMO-001\.json:/);
  assert.match(blocked.stdout, / {2}briefs\/extra\.json {2}forbidden by briefs\/\*\*/);
  assert.match(blocked.stdout, / {2}docs\/說明 筆記\.md {2}not in the allowed paths/);
  const command = /asdk (task verify DEMO-001 --check review --result pass --executor human --sha [0-9a-f]{40})/.exec(blocked.stdout);
  assert.ok(command, blocked.stdout);

  assert.equal(runAsdk(sb, command[1].split(' '), { cwd: root }).status, 0);
  const merged = runAsdk(sb, ['wt', 'finish', 'DEMO-001'], { cwd: root });
  assert.equal(merged.status, 0, merged.stdout + merged.stderr);
  assert.match(merged.stdout, /2 changed file\(s\) outside the brief's scope were accepted by a human review: briefs\/extra\.json, docs\/說明 筆記\.md/);
  assert.match(merged.stdout, /merged [0-9a-f]{12} as [0-9a-f]{12}/);
});

// R1: the merge is what counts. A worktree that cannot be removed, or must not be, is left,
// and removed later without anyone running anything again.

const eventsOf = (sb, name) => readEvents(sb.env).events.filter((e) => e.event === name);
// git cannot remove it and has touched nothing: a worktree it still knows.
const refuses = () => ({ ok: false, stdout: '', stderr: 'in use' });
// What git does on Windows when a session has the folder open: the files go, the folder stays, git forgets it.
const leavesTheFolder = (extra = null) => (wtPath, { cwd, env }) => {
  const removed = tryGit(['worktree', 'remove', wtPath], { cwd, env });
  assert.equal(removed.ok, true, removed.stderr);
  mkdirSync(path.join(wtPath, 'src'), { recursive: true });
  if (extra) writeFileSync(path.join(wtPath, extra), 'mine\n');
  return { ok: false, stdout: '', stderr: 'Permission denied' };
};

test('a worktree that cannot be removed is left: the merge counts, and a later call removes it', (t) => {
  const { sb, root } = setup(t, 'wt-left');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/due.mjs', 'export const due = 1;\n');

  const result = finishWorktree(sb.env, { taskId: 'DEMO-001', remove: refuses });
  assert.deepEqual([result.merged, result.cleanup, result.path], [true, { state: 'waiting' }, wt.path]);
  assert.equal(git(sb, root, 'log', '-1', '--format=%s').trim(), 'Merge feat/DEMO-001 (DEMO-001)');
  assert.equal(existsSync(wt.path), true);
  const marker = readWorktreeMarker(sb.env, 'demo-api', 'DEMO-001');
  assert.deepEqual([marker.merged, marker.cleanup], [{ head_sha: result.head_sha, merge_sha: result.merge_sha }, 'waiting']);
  assert.deepEqual(eventsOf(sb, 'wt.finish').map((e) => e.data.merge_sha), [result.merge_sha], 'the merge is on record whatever became of the folder');
  assert.deepEqual(eventsOf(sb, 'wt.cleanup').map((e) => e.data), [{ state: 'waiting' }]);
  assert.deepEqual(listWorktrees(sb.env), [], 'listing tries again, and now it can be removed');
  assert.equal(readWorktreeMarker(sb.env, 'demo-api', 'DEMO-001'), null);
  assert.equal(existsSync(wt.path), false);
  assert.equal(git(sb, root, 'branch', '--list', 'feat/*').trim(), '');
  assert.deepEqual(eventsOf(sb, 'wt.cleanup').map((e) => e.data.state), ['waiting', 'removed']);
});

test('a task that is merged is not gated again, also after it has ended', (t) => {
  const { sb } = setup(t, 'wt-again');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/due.mjs', 'export const due = 1;\n');
  const first = finishWorktree(sb.env, { taskId: 'DEMO-001', remove: refuses });
  const gates = () => loadTasks(sb.env).get('DEMO-001').gate_runs.length;
  assert.equal(gates(), 1);

  const still = finishWorktree(sb.env, { taskId: 'DEMO-001', remove: refuses });
  assert.deepEqual([still.already, still.merged, still.head_sha, still.merge_sha, still.cleanup], [true, true, first.head_sha, first.merge_sha, { state: 'waiting' }]);
  assert.equal(eventsOf(sb, 'wt.cleanup').length, 1, 'the same state is not recorded twice');

  endTask(sb.env, { taskId: 'DEMO-001', outcome: 'accepted', completedBy: 'ai' });
  const done = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual([done.already, done.cleanup], [true, { state: 'removed' }]);
  assert.equal(gates(), 1);
  assert.equal(eventsOf(sb, 'wt.finish').length, 1);
  assert.throws(() => finishWorktree(sb.env, { taskId: 'DEMO-001' }), /has ended/);
});

test('the empty folder git leaves is removed; a folder with a file in it never is', (t) => {
  const { sb, root } = setup(t, 'wt-empty');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/due.mjs', 'export const due = 1;\n');
  const empty = finishWorktree(sb.env, { taskId: 'DEMO-001', remove: leavesTheFolder() });
  assert.deepEqual(empty.cleanup, { state: 'removed' });
  assert.equal(existsSync(wt.path), false);
  assert.equal(readWorktreeMarker(sb.env, 'demo-api', 'DEMO-001'), null);

  startTask(sb.env, { taskId: 'DEMO-002', cwd: root, type: 'feature', risk: 'low' });
  const second = newWorktree(sb.env, { taskId: 'DEMO-002' });
  commitIn(sb, second.path, 'src/more.mjs', 'export const more = 2;\n');
  const kept = finishWorktree(sb.env, { taskId: 'DEMO-002', remove: leavesTheFolder('notes.txt') });
  assert.deepEqual(kept.cleanup, { state: 'kept', detail: 'files that are not of the merged commit' });
  assert.equal(git(sb, root, 'branch', '--list', 'feat/*').trim(), '', 'git had let go of the worktree, so the branch went');
  for (let i = 0; i < 2; i++) assert.deepEqual(sweepWorktrees(sb.env).map((w) => [w.task_id, w.state]), [['DEMO-002', 'kept']]);
  assert.equal(readFileSync(path.join(second.path, 'notes.txt'), 'utf8'), 'mine\n');
  assert.deepEqual(eventsOf(sb, 'wt.cleanup').map((e) => [e.task_id, e.data.state]), [['DEMO-001', 'removed'], ['DEMO-002', 'kept']]);
});

// A directory link in what git ignores is what a linking package manager or `npm link` leaves.
// On Windows git goes through it and empties what it points at; elsewhere git removes the
// link itself, so there this test passes with or without the step it is for.
test('a directory link in the worktree is taken out before git removes it: what it points at stays', (t) => {
  const { sb } = setup(t, 'wt-link');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/due.mjs', 'export const due = 1;\n');
  const shared = path.join(sb.root, '共用 套件', 'pkg');
  mkdirSync(shared, { recursive: true });
  writeFileSync(path.join(shared, 'index.js'), 'shared');
  mkdirSync(path.join(wt.path, 'node_modules'));
  symlinkSync(shared, path.join(wt.path, 'node_modules', 'pkg'), 'junction');

  const result = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual([result.merged, result.cleanup], [true, { state: 'removed' }]);
  assert.equal(existsSync(wt.path), false);
  assert.equal(readFileSync(path.join(shared, 'index.js'), 'utf8'), 'shared', 'what the link led to is not the worktree\'s to empty');
});

test('while a directory link cannot be taken out git is not asked, and a later call tries again', (t) => {
  const { sb, root } = setup(t, 'wt-link-left');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/due.mjs', 'export const due = 1;\n');
  let asked = 0;
  const counts = (wtPath, options) => {
    asked++;
    return tryGit(['worktree', 'remove', wtPath], options);
  };
  const left = { ok: false, removed: 0, detail: '1 directory link(s) that could not be taken out' };

  const result = finishWorktree(sb.env, { taskId: 'DEMO-001', remove: counts, dropLinks: () => left });
  assert.deepEqual([result.merged, result.cleanup], [true, { state: 'waiting', detail: left.detail }]);
  assert.equal(asked, 0, 'git would go through the link');
  assert.equal(existsSync(path.join(wt.path, 'src', 'due.mjs')), true);
  assert.equal(readWorktreeMarker(sb.env, 'demo-api', 'DEMO-001').cleanup, 'waiting');
  assert.equal(eventsOf(sb, 'wt.finish').length, 1);

  assert.deepEqual(listWorktrees(sb.env), [], 'the next call finds no link and removes the worktree');
  assert.equal(existsSync(wt.path), false);
  assert.equal(git(sb, root, 'branch', '--list', 'feat/*').trim(), '');
});

test('a size that cannot be counted is left out: the merge is on record all the same', (t) => {
  const { sb, root } = setup(t, 'wt-no-size');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/due.mjs', 'export const due = 1;\n');
  const fails = () => {
    throw new Error('git diff failed');
  };

  const result = finishWorktree(sb.env, { taskId: 'DEMO-001', measure: fails });
  assert.deepEqual([result.merged, result.cleanup], [true, { state: 'removed' }]);
  const [finish] = eventsOf(sb, 'wt.finish');
  assert.deepEqual([finish.data.merge_sha, finish.data.head_sha, 'files' in finish.data], [result.merge_sha, result.head_sha, false]);
  const task = loadTasks(sb.env).get('DEMO-001');
  assert.deepEqual([task.size, task.merged_sha, typeof task.merged_at], [null, result.head_sha, 'string'], 'merged, and nothing is said of its size');
  assert.equal(git(sb, root, 'log', '-1', '--format=%s').trim(), 'Merge feat/DEMO-001 (DEMO-001)');
});

// `git branch -d` asks whether the branch is in the one the main checkout is on. At a later
// try that may be another branch, and the task's branch was then left without a word.
test('the branch of a merged task goes when the main checkout is elsewhere, and is said to be left when it has more on it', (t) => {
  const { sb, root } = setup(t, 'wt-branch');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/due.mjs', 'export const due = 1;\n');
  finishWorktree(sb.env, { taskId: 'DEMO-001', remove: refuses });
  git(sb, root, 'switch', '-q', '-c', 'other', 'HEAD~1'); // a branch the merge is not in
  assert.equal(tryGit(['branch', '-d', 'feat/DEMO-001'], { cwd: root, env: sb.env }).ok, false, 'git would not');

  assert.deepEqual(listWorktrees(sb.env), []);
  assert.equal(git(sb, root, 'branch', '--list', 'feat/*').trim(), '');
  assert.equal(readWorktreeMarker(sb.env, 'demo-api', 'DEMO-001'), null);

  git(sb, root, 'switch', '-q', 'dev');
  startTask(sb.env, { taskId: 'DEMO-002', cwd: root, type: 'feature', risk: 'low' });
  const second = newWorktree(sb.env, { taskId: 'DEMO-002' });
  commitIn(sb, second.path, 'src/more.mjs', 'export const more = 2;\n');
  finishWorktree(sb.env, { taskId: 'DEMO-002', remove: refuses });
  // the folder goes by hand, and the branch gets a commit the merge does not have
  git(sb, root, 'worktree', 'remove', '--force', second.path);
  git(sb, root, 'switch', '-q', 'feat/DEMO-002');
  commitIn(sb, root, 'src/later.mjs', 'export const later = 3;\n', 'feat: later');
  git(sb, root, 'switch', '-q', 'other');

  const left = { state: 'kept', detail: 'a branch with commits made after the merge', branch: 'feat/DEMO-002' };
  for (let i = 0; i < 2; i++) assert.deepEqual(sweepWorktrees(sb.env), [{ task_id: 'DEMO-002', project_id: 'demo-api', ...left }]);
  assert.equal(git(sb, root, 'branch', '--list', 'feat/*', '--format=%(refname:short)').trim(), 'feat/DEMO-002');
  assert.equal(readWorktreeMarker(sb.env, 'demo-api', 'DEMO-002').cleanup, 'kept');
  assert.deepEqual(eventsOf(sb, 'wt.cleanup').map((e) => [e.task_id, e.data.state]), [['DEMO-001', 'waiting'], ['DEMO-001', 'removed'], ['DEMO-002', 'waiting'], ['DEMO-002', 'kept']]);

  const said = runAsdk(sb, ['wt', 'finish', 'DEMO-002'], { cwd: root });
  assert.equal(said.status, 0, said.stdout + said.stderr);
  assert.match(said.stdout, /the worktree is removed and its branch was left: it has a branch with commits made after the merge \(feat\/DEMO-002\)/);
  assert.match(said.stdout, /git branch -D feat\/DEMO-002/);
});

test('what was changed in a worktree after its merge is kept, committed or not', (t) => {
  const { sb, root } = setup(t, 'wt-changed');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/due.mjs', 'export const due = 1;\n');
  finishWorktree(sb.env, { taskId: 'DEMO-001', remove: refuses });

  writeFileSync(path.join(wt.path, 'src', 'later.mjs'), 'export const later = 3;\n');
  assert.deepEqual(sweepWorktrees(sb.env), [{ task_id: 'DEMO-001', project_id: 'demo-api', state: 'kept', detail: 'changes that are not committed' }]);
  git(sb, wt.path, 'add', '.');
  git(sb, wt.path, 'commit', '-q', '-m', 'feat: later');
  const [listed] = listWorktrees(sb.env);
  assert.deepEqual([listed.state, listed.detail, listed.branch, listed.path], ['kept', 'commits made after the merge', 'feat/DEMO-001', wt.path]);
  assert.equal(existsSync(path.join(wt.path, 'src', 'later.mjs')), true);
  assert.equal(git(sb, root, 'branch', '--list', 'feat/*', '--format=%(refname:short)').trim(), 'feat/DEMO-001', 'the branch has a commit dev does not');
  assert.equal(readWorktreeMarker(sb.env, 'demo-api', 'DEMO-001').cleanup, 'kept');
});

test('wt new sweeps on its way, for its own project; a report is not checked against a merged task', (t) => {
  const { sb, root } = setup(t, 'wt-sweep');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/due.mjs', 'export const due = 1;\n');
  finishWorktree(sb.env, { taskId: 'DEMO-001', remove: refuses });
  assert.throws(() => checkTaskReport(sb.env, { taskId: 'DEMO-001', text: '{}' }), /is merged already/);

  startTask(sb.env, { taskId: 'DEMO-002', cwd: root, type: 'feature', risk: 'low' });
  newWorktree(sb.env, { taskId: 'DEMO-002' });
  assert.equal(existsSync(wt.path), false);
  assert.deepEqual(listWorktrees(sb.env).map((w) => [w.task_id, w.state]), [['DEMO-002', 'open']]);
});

test('asdk wt finish with the folder in use: merged, exit 0, and task end removes it once it is free', { skip: process.platform !== 'win32' && 'a folder in use can be removed on POSIX' }, async (t) => {
  const { sb, root } = setup(t, 'wt-in-use');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/due.mjs', 'export const due = 1;\n');
  // A process whose working folder is the worktree, as a session left open has.
  const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { cwd: wt.path, stdio: 'ignore' });
  t.after(() => holder.kill());
  await new Promise((resolve) => holder.once('spawn', resolve));

  const finish = runAsdk(sb, ['wt', 'finish', 'DEMO-001'], { cwd: root });
  assert.equal(finish.status, 0, finish.stderr);
  const lines = finish.stdout.trim().split('\n').slice(-3);
  assert.match(lines[0], /^merged [0-9a-f]{12} as [0-9a-f]{12}$/);
  assert.equal(lines[1], `the worktree is still in use and was left (${wt.path})`);
  assert.equal(lines[2], 'It is removed at the next wt new, wt list or task end. Nothing has to be run again.');
  assert.match(git(sb, root, 'log', '-1', '--format=%s'), /^Merge feat\/DEMO-001/);

  const again = runAsdk(sb, ['wt', 'finish', 'DEMO-001'], { cwd: root });
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /^DEMO-001 is merged already: [0-9a-f]{12} as [0-9a-f]{12}\n/);
  const list = runAsdk(sb, ['wt', 'list'], { cwd: root });
  assert.match(list.stdout, /^demo-api {2}DEMO-001 {2}merged, waiting to be removed {2}feat\/DEMO-001 {2}/);

  const gone = new Promise((resolve) => holder.once('exit', resolve));
  holder.kill();
  await gone;
  const end = runAsdk(sb, ['task', 'end', 'DEMO-001', '--outcome', 'accepted', '--completed-by', 'ai'], { cwd: root });
  assert.equal(end.status, 0, end.stderr);
  assert.equal(existsSync(wt.path), false);
  assert.equal(readWorktreeMarker(sb.env, 'demo-api', 'DEMO-001'), null);
  assert.equal(runAsdk(sb, ['wt', 'list'], { cwd: root }).stdout.trim(), 'no worktrees');
  assert.deepEqual(eventsOf(sb, 'wt.cleanup').map((e) => e.data.state), ['waiting', 'removed']);
});

// R2: the project's own file says which branch integrates and what a new worktree gets a copy of.

test('a project that says who it is needs no registering, and its own file names the integration branch', (t) => {
  const sb = createSandbox(t, 'wt-own-file');
  const root = makeDemoRepo(sb, sb.join('示範 專案'));
  git(sb, root, 'switch', '-q', '-c', 'trunk');
  writeFileSync(path.join(root, '.asdk', 'project.json'), JSON.stringify({ schema_version: 1, id: 'demo-own', integration_branch: 'trunk', worktree_copy_files: ['local.txt'] }));
  writeFileSync(path.join(root, '.gitignore'), `${readFileSync(path.join(root, '.gitignore'), 'utf8')}local.txt\n`);
  git(sb, root, 'commit', '-q', '-am', 'chore: trunk integrates');
  writeFileSync(path.join(root, 'local.txt'), 'mine\n');

  assert.deepEqual(ensureRegistered(sb.env, root), { id: 'demo-own', root, added: true });
  assert.deepEqual(loadConfig(sb.env).projects, [{ id: 'demo-own', root }], 'the registry holds where the project is, and nothing the file says');
  startTask(sb.env, { taskId: 'DEMO-001', cwd: root, type: 'feature', risk: 'low' });
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual(wt.copied, ['local.txt']);
  assert.equal(git(sb, wt.path, 'merge-base', 'HEAD', 'trunk').trim(), git(sb, root, 'rev-parse', 'trunk').trim());

  commitIn(sb, wt.path, 'src/due.mjs', 'export const due = 1;\n');
  const trunkBefore = git(sb, root, 'rev-parse', 'trunk').trim();
  const dev = git(sb, root, 'rev-parse', 'dev').trim();
  const result = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.equal(result.merged, true);
  assert.equal(result.gate.summary.base_sha, trunkBefore, 'the gate measures the change against trunk');
  assert.equal(git(sb, root, 'log', '-1', '--format=%s', 'trunk').trim(), 'Merge feat/DEMO-001 (DEMO-001)');
  assert.equal(git(sb, root, 'rev-parse', 'dev').trim(), dev, 'dev did not move');
});

// R3: why a commit was not merged is on record each time, and a merge says how large the change was.

test('each time wt finish does not merge, the reason and the commit are recorded; a merge records the size', (t) => {
  const { sb, root } = setup(t, 'wt-refused', 'high');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  // The id of the change is held by a test of its own, below.
  const refused = () => eventsOf(sb, 'wt.refused').map(({ data: { change_id: id, ...data } }) => (assert.match(id, /^[0-9a-f]{40}$/), data));

  // The gate fails.
  commitIn(sb, wt.path, 'test/unit/broken.test.mjs', "import { test } from 'node:test';\ntest('no', () => { throw new Error('no'); });\n");
  const a = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual(refused(), [{ reason: 'gate', head_sha: a.head_sha, gate: 'G2' }]);

  // The test is put right, and a file outside the scope of the brief comes with it.
  commitIn(sb, wt.path, 'test/unit/broken.test.mjs', "import { test } from 'node:test';\ntest('yes', () => {});\n");
  commitIn(sb, wt.path, 'briefs/DEMO-001.json', readFileSync(path.join(wt.path, 'briefs', 'DEMO-001.json'), 'utf8').replace('Add due dates', 'Add the due dates'));
  const b = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual([b.reason, refused().at(-1)], ['scope', { reason: 'scope', head_sha: b.head_sha, gate: 'G2', outside_scope: 1 }]);

  // Back inside the scope: the gate passes and the reviews are missing; asked twice, recorded twice.
  git(sb, wt.path, 'checkout', '-q', 'dev', '--', 'briefs/DEMO-001.json');
  git(sb, wt.path, 'commit', '-q', '-m', 'chore: leave the brief');
  const c = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual(refused().slice(2), Array(2).fill({ reason: 'reviews', head_sha: c.head_sha, gate: 'G2', blocked: false }));

  // An agent's review fails: the same reason, said as blocked.
  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'fail', executor: 'agent', sha: c.head_sha });
  finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual(refused().at(-1), { reason: 'reviews', head_sha: c.head_sha, gate: 'G2', blocked: true });

  // A person overrules it and an agent agrees: merged, nothing more refused, and the size is in the merge.
  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'agent', sha: c.head_sha });
  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'human', sha: c.head_sha });
  const merged = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.equal(merged.merged, true, merged.reason);
  assert.equal(refused().length, 5);
  const [finish] = eventsOf(sb, 'wt.finish');
  const { files, lines_added: added, lines_deleted: deleted, files_test: tests, lines_test: testLines, files_code: code, files_config: config } = finish.data;
  assert.deepEqual([files, added, deleted, tests, testLines, code, config], [1, 2, 0, 1, 2, 0, 0], 'the brief was put back, so the change is the one test file');
  assert.ok(Object.keys(finish.data).length <= 32 && Object.values(finish.data).every((v) => typeof v !== 'object'));

  // The task's record and its row.
  const record = loadTasks(sb.env).get('DEMO-001');
  assert.deepEqual(record.refusals.map((r) => `${r.reason}${r.blocked ? ' (blocked)' : ''}`), ['gate', 'scope', 'reviews', 'reviews', 'reviews (blocked)']);
  assert.deepEqual([record.merged_sha, record.size.files, record.size.lines_test], [c.head_sha, 1, 2]);
  assert.ok(record.gate_runs.every((g) => Number.isInteger(g.ms) && g.ms >= 0));
  const row = JSON.parse(runAsdk(sb, ['report', '--json'], { cwd: root }).stdout).rows[0];
  assert.deepEqual([row.sent_back, row.asked_person, row.flaky_gates, row.files_changed, row.lines_changed, row.lines_test, row.lines_code], [2, 1, 0, 1, 2, 2, 0]);
  assert.ok(row.gate_min >= 0 && row.review_wait_h >= 0);
});

test('a change that waits while the integration branch moves keeps its id: it is not sent back, and asked about once', (t) => {
  const { sb, root } = setup(t, 'wt-change-id', 'medium');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  commitIn(sb, wt.path, 'src/extra.mjs', 'export const x = 1;\n');
  const ids = () => eventsOf(sb, 'wt.refused').map((e) => e.data.change_id);

  // A review is asked for. Another task is merged meanwhile, into a file this one does not touch.
  const a = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.equal(a.reason, 'reviews');
  commitIn(sb, root, 'docs/other.md', 'another task\n', 'docs: another task');
  const b = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.equal(b.reason, 'reviews');
  assert.notEqual(b.head_sha, a.head_sha, 'the rebase gave the change another commit');
  assert.equal(ids()[1], ids()[0], 'and it is the change it was');

  // The agent changes its work: another change.
  commitIn(sb, wt.path, 'src/extra.mjs', 'export const x = 2;\n', 'fix: two');
  const c = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.notEqual(ids()[2], ids()[1]);

  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'human', sha: c.head_sha });
  const merged = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.equal(merged.merged, true, merged.reason);
  assert.equal(eventsOf(sb, 'wt.finish')[0].data.change_id, ids()[2]);

  // Three stops for a review on three commits, of two versions; neither was refused for what it is.
  const record = loadTasks(sb.env).get('DEMO-001');
  assert.deepEqual([record.refusals.length, new Set(record.refusals.map((r) => r.sha)).size, new Set(record.refusals.map((r) => r.change)).size, record.merged_change], [3, 3, 2, ids()[2]]);
  const row = JSON.parse(runAsdk(sb, ['report', '--json'], { cwd: root }).stdout).rows[0];
  assert.deepEqual([row.asked_person, row.sent_back, row.conflicts], [2, 0, 0]);
});

test('a review recorded with the id of its change is not lost when the integration branch moves', (t) => {
  const { sb, root } = setup(t, 'wt-review-change', 'medium');
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  const line = (text) => text + String.fromCharCode(10);
  commitIn(sb, wt.path, 'src/extra.mjs', line('export const x = 1;'));
  const other = (n) => commitIn(sb, root, `docs/other-${n}.md`, line('another task'), 'docs: another task');
  const change = () => eventsOf(sb, 'wt.refused').at(-1).data.change_id;

  // A review recorded without the id of the change is of its commit: the rebase leaves it behind.
  const a = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.equal(a.reason, 'reviews');
  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'agent', sha: a.head_sha });
  other(1);
  const b = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual([b.reason, b.head_sha === a.head_sha], ['reviews', false]);

  // A failed review of the change stands at the next commit of that change.
  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'fail', executor: 'agent', sha: b.head_sha, change: change() });
  other(2);
  const c = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.deepEqual([c.reason, c.reviews.blocked, c.head_sha === b.head_sha], ['reviews', true, false]);

  // A person passes the change; the branch moves once more, and the merge is of a commit nobody reviewed by its hash.
  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'human', sha: c.head_sha, change: change() });
  other(3);
  const merged = finishWorktree(sb.env, { taskId: 'DEMO-001' });
  assert.equal(merged.merged, true, merged.reason);
  assert.notEqual(merged.head_sha, c.head_sha);
  assert.equal(merged.gate.summary.result, 'pass', 'the gate ran on the commit that was merged');
  assert.equal(loadTasks(sb.env).get('DEMO-001').gate_runs.at(-1).sha, merged.head_sha);

  // The id of a change goes with a review, and is an id.
  assert.throws(() => verifyTask(sb.env, { taskId: 'DEMO-001', check: 'unit', result: 'pass', executor: 'script', change: change() }), /goes with a review/);
  assert.throws(() => verifyTask(sb.env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'human', sha: c.head_sha, change: 'abc' }), /40 hex digits/);
});
