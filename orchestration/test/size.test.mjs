// R3: what the kit counts by itself: the size of a change, and how a task went.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSandbox, git, makeRepo } from '../../test/helpers/sandbox.mjs';
import { courseOf } from '../../collector/lib/report.mjs';
import { changeSize, kindOf, KINDS, sizeOf } from '../lib/size.mjs';

const NUL = String.fromCharCode(0);
const TAB = String.fromCharCode(9);
const LF = String.fromCharCode(10);
const lines = (n, word = 'line') => Array.from({ length: n }, (_, i) => `${word} ${i}`).join(LF) + LF;

test('the kind of a file is told by where it is and what it is called', () => {
  const kinds = {
    code: ['src/a.mjs', 'lib/server.ts', 'main.go', 'src/config.ts', 'tools/build.sh', 'src/testing.mjs', 'src/contest/a.mjs'],
    test: ['src/a.test.mjs', 'web/list.spec.tsx', 'test/unit/a.mjs', 'tests/fixtures/data.json', 'pkg/server_test.go', 'test_parser.py', 'lib/spec/helper.rb', 'app/__tests__/a.js', 'e2e/login.ts'],
    docs: ['README.md', 'docs/guide.md', 'docs/api.html', 'CHANGELOG.md', 'notes.txt', 'test/README.md'],
    config: ['package.json', '.asdk/gates.json', '.github/workflows/ci.yml', '.gitignore', 'Dockerfile', 'tsconfig.json', 'config/app.toml', '.claude/agents/implementer.md'.replace('.md', '.yaml')],
    other: ['package-lock.json', 'pnpm-lock.yaml', 'web/yarn.lock', 'Cargo.lock', 'logo.png', 'assets/font.woff2', 'dist/app.js.map'],
  };
  assert.deepEqual(Object.keys(kinds), KINDS);
  for (const [kind, files] of Object.entries(kinds)) for (const file of files) assert.equal(kindOf(file), kind, file);
  assert.equal(kindOf('SRC/A.TEST.MJS'), 'test', 'whatever case the name has');
});

test('lines are summed by kind; lock files and binary files count as files only; a renamed file counts once', () => {
  const numstat = [`3${TAB}1${TAB}src/a.mjs`, `10${TAB}0${TAB}test/a.test.mjs`, `-${TAB}-${TAB}logo.png`, `900${TAB}800${TAB}package-lock.json`, `2${TAB}2${TAB}`, 'old/name.md', 'docs/name.md', `1${TAB}0${TAB}.asdk/gates.json`, ''].join(NUL);
  assert.deepEqual(sizeOf(numstat), {
    files: 6,
    lines_added: 16,
    lines_deleted: 3,
    files_code: 1,
    lines_code: 4,
    files_test: 1,
    lines_test: 10,
    files_docs: 1,
    lines_docs: 4,
    files_config: 1,
    lines_config: 1,
    files_other: 2,
  });
  assert.deepEqual(sizeOf(''), { files: 0, lines_added: 0, lines_deleted: 0, files_code: 0, lines_code: 0, files_test: 0, lines_test: 0, files_docs: 0, lines_docs: 0, files_config: 0, lines_config: 0, files_other: 0 });
  assert.ok(Object.values(sizeOf(numstat)).every((value) => Number.isInteger(value)), 'numbers only: an event keeps no path');
  assert.ok(Object.keys(sizeOf(numstat)).length <= 16);
});

test('the size of a real change, measured against the branch it is merged into', (t) => {
  const sb = createSandbox(t, 'size');
  const repo = makeRepo(sb, sb.join('專案 夾'), { 'src/old-name.mjs': lines(30), 'README.md': `# demo${LF}`, 'package-lock.json': lines(5, 'lock') });
  const base = git(sb, repo, 'rev-parse', 'HEAD').trim();
  git(sb, repo, 'switch', '-q', '-c', 'task');
  mkdirSync(path.join(repo, 'test'));
  writeFileSync(path.join(repo, 'test', 'a.test.mjs'), lines(12));
  writeFileSync(path.join(repo, 'src', 'new.mjs'), lines(8));
  writeFileSync(path.join(repo, 'package-lock.json'), lines(400, 'lock'));
  writeFileSync(path.join(repo, 'logo.png'), Buffer.from([0, 1, 2, 0, 255, 0]));
  renameSync(path.join(repo, 'src', 'old-name.mjs'), path.join(repo, 'src', 'new-name.mjs'));
  git(sb, repo, 'add', '-A');
  git(sb, repo, 'commit', '-q', '-m', 'feat: change');
  // The branch it will be merged into moves on meanwhile; that is not the task's change.
  git(sb, repo, 'switch', '-q', 'main');
  writeFileSync(path.join(repo, 'README.md'), `# demo${LF}more${LF}`);
  git(sb, repo, 'commit', '-q', '-am', 'docs: more');

  const size = changeSize(repo, sb.env, { base: git(sb, repo, 'rev-parse', 'main').trim(), head: git(sb, repo, 'rev-parse', 'task').trim() });
  assert.deepEqual([size.files, size.lines_added, size.lines_deleted], [5, 20, 0], 'the lock file and the picture are files, the renamed file has no line changed');
  assert.deepEqual([size.files_code, size.lines_code, size.files_test, size.lines_test, size.files_other, size.files_docs], [2, 8, 1, 12, 2, 0]);
  assert.notEqual(base, git(sb, repo, 'rev-parse', 'main').trim());
});

// How a task went, from its record.
const at = (minute) => new Date(Date.UTC(2030, 0, 7, 9, minute)).toISOString();
const task = (more = {}) => ({ gate_runs: [], refusals: [], verifications: [], size: null, merged_sha: undefined, ...more });
const run = (minute, result, sha, ms = 30_000, gate = 'G2') => ({ ts: at(minute), gate, result, sha, ms });
const SIZE = { files: 3, lines_added: 40, lines_deleted: 10, files_code: 2, lines_code: 30, files_test: 1, lines_test: 20, files_docs: 0, lines_docs: 0, files_config: 0, lines_config: 0, files_other: 0 };

test('a task from before these were recorded has nothing said about it, except what its gate runs say', () => {
  const old = courseOf(task({ gate_runs: [{ ts: at(0), gate: 'G1', result: 'fail', sha: 'a' }, { ts: at(5), gate: 'G1', result: 'pass', sha: 'a' }] }));
  assert.deepEqual(old, { gate_min: null, sent_back: null, flaky_gates: 1, conflicts: null, asked_person: null, review_wait_h: null, files_changed: null, lines_changed: null, lines_code: null, lines_test: null, lines_docs: null, lines_config: null });
  assert.equal(courseOf(task()).flaky_gates, 0);
  assert.equal(courseOf(task({ gate_runs: [run(0, 'pass', 'a', 30_000), { ...run(1, 'pass', 'a'), ms: null }] })).gate_min, null, 'a sum with a run of unknown length would be too small');
});

test('merged at the first try: nothing sent back, nobody asked, and its size', () => {
  const course = courseOf(task({ gate_runs: [run(0, 'pass', 'a', 95_000)], size: SIZE, merged_sha: 'a', merged_change: 'X' }));
  assert.deepEqual(course, { gate_min: 1.58, sent_back: 0, flaky_gates: 0, conflicts: 0, asked_person: 0, review_wait_h: null, files_changed: 3, lines_changed: 50, lines_code: 30, lines_test: 20, lines_docs: 0, lines_config: 0 });
});

test('versions that were refused and replaced are sent back; a commit that only waited for its review is not', () => {
  const course = courseOf(
    task({
      // a: the gate fails. b: outside the scope. c: passes, waits for a review (asked twice), is reviewed and merged.
      gate_runs: [run(0, 'fail', 'a'), run(10, 'pass', 'b'), run(20, 'pass', 'c'), run(31, 'pass', 'c'), run(95, 'pass', 'c')],
      refusals: [
        { ts: at(0), reason: 'gate', sha: 'a', blocked: false },
        { ts: at(10), reason: 'scope', sha: 'b', blocked: false },
        { ts: at(20), reason: 'reviews', sha: 'c', blocked: false },
        { ts: at(31), reason: 'reviews', sha: 'c', blocked: false },
      ],
      verifications: [
        { ts: at(25), check: 'review', result: 'pass', executor: 'agent', sha: 'c' },
        { ts: at(15), check: 'review', result: 'pass', executor: 'human', sha: 'b' },
        { ts: at(92), check: 'review', result: 'pass', executor: 'human', sha: 'c' },
      ],
      size: SIZE,
      merged_sha: 'c',
    }),
  );
  assert.deepEqual([course.sent_back, course.flaky_gates, course.asked_person, course.review_wait_h, course.gate_min], [2, 0, 1, 1.2, 2.5]);
});

test('a gate that failed and passed on one commit sent nothing back; a failed review did; an unanswered ask has no wait', () => {
  const flaky = courseOf(task({ gate_runs: [run(0, 'fail', 'a'), run(1, 'pass', 'a')], refusals: [{ ts: at(0), reason: 'gate', sha: 'a', blocked: false }], size: SIZE, merged_sha: 'a' }));
  assert.deepEqual([flaky.sent_back, flaky.flaky_gates], [0, 1]);

  const rejected = courseOf(
    task({
      gate_runs: [run(0, 'pass', 'a'), run(40, 'pass', 'b')],
      refusals: [{ ts: at(0), reason: 'reviews', sha: 'a', blocked: false }, { ts: at(12), reason: 'reviews', sha: 'a', blocked: true }, { ts: at(40), reason: 'reviews', sha: 'b', blocked: false }],
      verifications: [{ ts: at(10), check: 'review', result: 'fail', executor: 'human', sha: 'a' }],
    }),
  );
  assert.deepEqual([rejected.sent_back, rejected.asked_person, rejected.review_wait_h, rejected.files_changed], [1, 2, 0.17, null], 'the review of a was answered after ten minutes; b still waits');

  const waiting = courseOf(task({ gate_runs: [run(0, 'pass', 'a')], refusals: [{ ts: at(0), reason: 'reviews', sha: 'a', blocked: false }] }));
  assert.deepEqual([waiting.sent_back, waiting.asked_person, waiting.review_wait_h], [0, 1, null]);
});

test('a change that got a new commit by a rebase is one version: not sent back, and asked about once', () => {
  // The integration branch moved between two tries. a and b are two commits of the change X.
  const accepted = courseOf(
    task({
      gate_runs: [run(0, 'pass', 'a'), run(30, 'pass', 'b'), run(40, 'pass', 'b')],
      refusals: [{ ts: at(0), reason: 'scope', sha: 'a', change: 'X', blocked: false }, { ts: at(30), reason: 'scope', sha: 'b', change: 'X', blocked: false }],
      verifications: [{ ts: at(5), check: 'review', result: 'pass', executor: 'human', sha: 'a' }, { ts: at(35), check: 'review', result: 'pass', executor: 'human', sha: 'b' }],
      size: SIZE,
      merged_sha: 'b',
      merged_change: 'X',
    }),
  );
  assert.deepEqual([accepted.sent_back, accepted.asked_person, accepted.conflicts], [0, 0, 0], 'the files outside the scope were accepted: nothing was replaced');

  // A review is asked for on a, a person reviews a, and the rebased b is asked about again: one version, one wait.
  const asked = courseOf(
    task({
      gate_runs: [run(0, 'pass', 'a'), run(30, 'pass', 'b')],
      refusals: [{ ts: at(0), reason: 'reviews', sha: 'a', change: 'X', blocked: false }, { ts: at(30), reason: 'reviews', sha: 'b', change: 'X', blocked: false }],
      verifications: [{ ts: at(12), check: 'review', result: 'pass', executor: 'human', sha: 'a' }],
    }),
  );
  assert.deepEqual([asked.sent_back, asked.asked_person, asked.review_wait_h], [0, 1, 0.2]);

  // The gate failed on a and passed on b, the change as it was: nothing was sent back, and it is not called flaky.
  const moved = courseOf(
    task({
      gate_runs: [run(0, 'fail', 'a'), run(30, 'pass', 'b')],
      refusals: [{ ts: at(0), reason: 'gate', sha: 'a', change: 'X', blocked: false }],
      size: SIZE,
      merged_sha: 'b',
      merged_change: 'X',
    }),
  );
  assert.deepEqual([moved.sent_back, moved.flaky_gates], [0, 0]);

  // Another change is another version, as before.
  const replaced = courseOf(
    task({
      gate_runs: [run(0, 'fail', 'a'), run(30, 'pass', 'b')],
      refusals: [{ ts: at(0), reason: 'gate', sha: 'a', change: 'X', blocked: false }],
      size: SIZE,
      merged_sha: 'b',
      merged_change: 'Y',
    }),
  );
  assert.equal(replaced.sent_back, 1);
});

test('a stop for a conflict is counted as one, and sends nothing back; before conflicts were recorded nothing is said', () => {
  const course = courseOf(
    task({
      gate_runs: [run(10, 'pass', 'b')],
      refusals: [{ ts: at(0), reason: 'conflict', sha: 'a', change: null, blocked: false }, { ts: at(5), reason: 'conflict', sha: 'a', change: null, blocked: false }],
      size: SIZE,
      merged_sha: 'b',
      merged_change: 'X',
    }),
  );
  assert.deepEqual([course.conflicts, course.sent_back, course.asked_person], [2, 0, 0]);

  // Events without an id: their commits stand for them, as they always did, and the count of conflicts is empty.
  const old = courseOf(
    task({
      gate_runs: [run(0, 'pass', 'a'), run(30, 'pass', 'b')],
      refusals: [{ ts: at(0), reason: 'reviews', sha: 'a', blocked: false }, { ts: at(30), reason: 'reviews', sha: 'b', blocked: false }],
      size: SIZE,
      merged_sha: 'b',
    }),
  );
  assert.deepEqual([old.asked_person, old.conflicts], [2, null]);
});
