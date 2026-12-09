// The id of a change: the same through a rebase, another when the change is another.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSandbox, git } from '../../test/helpers/sandbox.mjs';
import { changeId, idOfDiff } from '../lib/change-id.mjs';

const LF = String.fromCharCode(10);
const lines = (...all) => all.join(LF) + LF;

test('the id of a diff leaves out the blob ids and where a hunk is, and nothing of the change', () => {
  const diff = (index, hunk, added) => lines('diff --git a/src/a.mjs b/src/a.mjs', index, '--- a/src/a.mjs', '+++ b/src/a.mjs', hunk, ' before', `+${added}`, ' after');
  const id = idOfDiff(diff('index 1111111..2222222 100644', '@@ -10,2 +10,3 @@ function one() {', 'new'));
  assert.match(id, /^[0-9a-f]{40}$/);
  assert.equal(idOfDiff(diff('index 3333333..4444444 100644', '@@ -42,2 +42,3 @@ function two() {', 'new')), id, 'other blobs, another place in the file');
  assert.notEqual(idOfDiff(diff('index 1111111..2222222 100644', '@@ -10,2 +10,3 @@ function one() {', 'newer')), id, 'another line added');
  // A line of the change that reads like a header is a line of the change.
  assert.notEqual(idOfDiff(lines('diff --git a/a b/a', '--- a/a', '+++ b/a', '@@ -1 +1,2 @@', ' x', '+index 1')), idOfDiff(lines('diff --git a/a b/a', '--- a/a', '+++ b/a', '@@ -1 +1,2 @@', ' x', '+index 2')));
});

test('a change keeps its id when the integration branch moves, in another file or elsewhere in the same one', (t) => {
  const sb = createSandbox(t, 'change-id');
  const repo = sb.join('專案 資料夾');
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  const write = (rel, content) => writeFileSync(path.join(repo, rel), content);
  const commit = (message) => {
    git(sb, repo, 'add', '-A');
    git(sb, repo, 'commit', '-q', '-m', message);
  };
  const head = (ref = 'HEAD') => git(sb, repo, 'rev-parse', ref).trim();
  const idOf = (ref = 'task') => changeId(repo, sb.env, { base: head('main'), head: head(ref) });
  const body = Array.from({ length: 30 }, (_, i) => `export const v${i} = ${i};`);

  git(sb, repo, 'init', '-q', '-b', 'main');
  write('src/a.mjs', lines(...body));
  write('pic.bin', Buffer.from([0, 1, 2, 3, 255]));
  commit('chore: start');

  // The task: a line at the end of a file, a new file with a name in Chinese, a binary file.
  git(sb, repo, 'switch', '-q', '-c', 'task');
  write('src/a.mjs', lines(...body, 'export const added = true;'));
  write('src/新 檔案.mjs', lines('export const x = 1;'));
  write('pic.bin', Buffer.from([0, 9, 9, 9, 255]));
  commit('feat: the task');
  const first = idOf();
  assert.match(first, /^[0-9a-f]{40}$/);

  // Another task is merged: another file, and the top of the file this task changes at its end.
  git(sb, repo, 'switch', '-q', 'main');
  write('OTHER.md', lines('another task'));
  write('src/a.mjs', lines('// a line another task added', ...body));
  commit('docs: another task');
  git(sb, repo, 'switch', '-q', 'task');
  const before = head();
  git(sb, repo, 'rebase', '-q', 'main');
  assert.notEqual(head(), before, 'the rebase made another commit');
  assert.equal(idOf(), first, 'of the same change');

  // The message alone is not the change.
  git(sb, repo, 'commit', '-q', '--amend', '-m', 'feat: the task, said otherwise');
  assert.equal(idOf(), first);

  // Each of these is another change: a line, the binary file, a file more.
  write('src/新 檔案.mjs', lines('export const x = 2;'));
  commit('fix: two');
  const second = idOf();
  assert.notEqual(second, first);
  write('pic.bin', Buffer.from([0, 7, 7, 7, 255]));
  commit('fix: the picture');
  const third = idOf();
  assert.equal(new Set([first, second, third]).size, 3);

  // What cannot be told is null, and nothing is thrown.
  assert.equal(changeId(repo, sb.env, { base: head('main'), head: '0'.repeat(40) }), null);
  assert.equal(changeId(sb.join('not here'), sb.env, { base: 'a', head: 'b' }), null);
});
