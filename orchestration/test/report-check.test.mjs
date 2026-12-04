import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSandbox, git, makeDemoRepo, runAsdk } from '../../test/helpers/sandbox.mjs';
import { registerProject } from '../../collector/lib/registry.mjs';
import { readEvents } from '../../collector/lib/store.mjs';
import { startTask, verifyTask } from '../../collector/lib/tasks.mjs';
import { runGate } from '../../governance/gate/gate.mjs';
import { briefHashes, checkReport, checkTaskReport, ISSUE_KINDS, NOTE_KINDS, recordedResults } from '../lib/report-check.mjs';
import { findReport } from '../lib/report-text.mjs';
import { newWorktree } from '../lib/worktree.mjs';

const BACKSLASH = String.fromCharCode(92);
const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

const BRIEF_TEXT = `${JSON.stringify({ task_id: 'DEMO-001', acceptance_criteria: [{ id: 'AC1', text: 'one' }, { id: 'AC2', text: 'two' }] }, null, 2)}\n`;
const BRIEF = { text: BRIEF_TEXT, brief: JSON.parse(BRIEF_TEXT) };

/** A report that agrees with `facts()`; `over` replaces fields, and a field set to undefined is left out. */
function report(over = {}) {
  const r = {
    schema_version: 1,
    task_id: 'DEMO-001',
    brief_sha256: sha256(BRIEF_TEXT),
    agent: { role: 'implementer', tool: 'claude-code' },
    status: 'completed',
    head_sha: HEAD,
    changed_files: ['src/due.mjs', 'test/unit/due.test.mjs'],
    acceptance: [
      { id: 'AC1', status: 'met', evidence: '3 tests pass' },
      { id: 'AC2', status: 'met', evidence: 'scenario AC2 passes' },
    ],
    checks: [{ check: 'unit', result: 'pass', command: 'node --test' }],
    summary: 'Added due dates.',
    ...over,
  };
  for (const [k, v] of Object.entries(r)) if (v === undefined) delete r[k];
  return r;
}

const facts = (over = {}) => ({
  taskId: 'DEMO-001',
  report: report(),
  brief: BRIEF,
  head: HEAD,
  changed: ['src/due.mjs', 'test/unit/due.test.mjs'],
  results: [{ check: 'lint', result: 'pass' }, { check: 'unit', result: 'pass' }],
  ...over,
});

const kinds = (items) => items.map((i) => i.kind);

test('a report that agrees with everything passes', () => {
  const r = checkReport(facts());
  assert.deepEqual(r, { verdict: 'PASS', status: 'completed', head_sha: HEAD, issues: [], notes: [] });
});

test('every kind of issue and note has a sentence', () => {
  for (const text of [...Object.values(ISSUE_KINDS), ...Object.values(NOTE_KINDS)]) assert.ok(text.length > 10);
});

test('a reply without a report, or with one that is not valid, is an issue', () => {
  const none = checkReport(facts({ report: null }));
  assert.deepEqual([none.verdict, kinds(none.issues), none.status], ['ISSUES', ['no_report'], null]);

  const extra = checkReport(facts({ report: report({ confidence: 'high' }) }));
  assert.equal(extra.verdict, 'ISSUES');
  assert.deepEqual(kinds(extra.issues), ['invalid']);
  assert.match(extra.issues[0].detail, /confidence/);

  // A fault of form does not hide what else is wrong.
  const both = checkReport(facts({ report: report({ confidence: 'high', changed_files: ['src/due.mjs'] }) }));
  assert.deepEqual(kinds(both.issues), ['invalid', 'files_not_reported']);
});

test('the report must be for this task and this brief', () => {
  const other = checkReport(facts({ report: report({ task_id: 'DEMO-002' }) }));
  assert.deepEqual(other.issues, [{ kind: 'task_id', detail: 'DEMO-002' }]);

  const hash = checkReport(facts({ report: report({ brief_sha256: 'c'.repeat(64) }) }));
  assert.deepEqual(kinds(hash.issues), ['brief_hash']);
});

test('a brief checked out with other line ends has the same brief', () => {
  const crlf = BRIEF_TEXT.split('\n').join('\r\n');
  assert.notEqual(sha256(crlf), sha256(BRIEF_TEXT));
  assert.ok(briefHashes(BRIEF_TEXT).has(sha256(crlf)));
  assert.ok(briefHashes(crlf).has(sha256(BRIEF_TEXT)));
  assert.equal(checkReport(facts({ report: report({ brief_sha256: sha256(crlf) }) })).verdict, 'PASS');
  assert.equal(checkReport(facts({ report: report({ brief_sha256: sha256(BRIEF_TEXT).toUpperCase() }) })).issues.some((i) => i.kind === 'brief_hash'), false);
});

test('without a brief on the integration branch, its hash and criteria are not compared', () => {
  const r = checkReport(facts({ brief: null, report: report({ brief_sha256: 'c'.repeat(64), acceptance: [{ id: 'AC9', status: 'met', evidence: 'x' }] }) }));
  assert.deepEqual([r.verdict, kinds(r.issues), kinds(r.notes)], ['PASS', [], ['no_brief']]);
});

test('head_sha must be the commit the branch is at', () => {
  const r = checkReport(facts({ report: report({ head_sha: OTHER }) }));
  assert.deepEqual(r.issues, [{ kind: 'head_sha', detail: OTHER }]);

  // A shortened hash of the right commit is a fault of form only.
  const short = checkReport(facts({ report: report({ head_sha: HEAD.slice(0, 12) }) }));
  assert.deepEqual(kinds(short.issues), ['invalid']);
  const wrongShort = checkReport(facts({ report: report({ head_sha: OTHER.slice(0, 12) }) }));
  assert.deepEqual(kinds(wrongShort.issues), ['invalid', 'head_sha']);
});

test('changed_files is compared with the change, both ways', () => {
  const r = checkReport(facts({ report: report({ changed_files: ['src/due.mjs', 'README.md'] }) }));
  assert.deepEqual(r.issues, [
    { kind: 'files_not_reported', detail: 'test/unit/due.test.mjs' },
    { kind: 'files_not_changed', detail: 'README.md' },
  ]);

  // The same files, written as Windows or with a leading "./".
  const written = checkReport(facts({ report: report({ changed_files: [['src', 'due.mjs'].join(BACKSLASH), './test/unit/due.test.mjs'] }) }));
  assert.equal(written.verdict, 'PASS');

  // Not known: not compared.
  assert.equal(checkReport(facts({ changed: null, report: report({ changed_files: ['x'] }) })).verdict, 'PASS');
});

test('a file name outside ASCII is compared as it is', () => {
  const files = ['文件/說明 一.md', 'src/due.mjs'];
  assert.equal(checkReport(facts({ changed: files, report: report({ changed_files: files }) })).verdict, 'PASS');
  const r = checkReport(facts({ changed: files, report: report({ changed_files: ['src/due.mjs'] }) }));
  assert.deepEqual(r.issues, [{ kind: 'files_not_reported', detail: '文件/說明 一.md' }]);
});

test('a check reported as passed is held against what the kit recorded', () => {
  const contradicted = checkReport(facts({ results: [{ check: 'unit', result: 'pass' }, { check: 'unit', result: 'fail' }] }));
  assert.deepEqual(contradicted.issues, [{ kind: 'check_contradicted', detail: 'unit: reported pass, recorded fail' }]);

  // The latest result counts.
  assert.equal(checkReport(facts({ results: [{ check: 'unit', result: 'fail' }, { check: 'unit', result: 'pass' }] })).verdict, 'PASS');

  const unverified = checkReport(facts({ report: report({ checks: [{ check: 'unit', result: 'pass' }, { check: 'integration', result: 'pass' }] }) }));
  assert.deepEqual([unverified.verdict, unverified.notes], ['PASS', [{ kind: 'check_unverified', detail: 'integration' }]]);

  const own = checkReport(facts({ report: report({ checks: [{ check: 'unit', result: 'fail' }, { check: 'ui', result: 'not_run' }] }) }));
  assert.deepEqual(own.issues, [{ kind: 'check_not_passed', detail: 'unit: fail' }]);
  assert.deepEqual(own.notes, [{ kind: 'check_not_run', detail: 'ui' }]);
});

test('every criterion of the brief needs an entry that says met', () => {
  const r = checkReport(
    facts({
      report: report({
        acceptance: [
          { id: 'AC1', status: 'not_verified' },
          { id: 'AC3', status: 'met', evidence: 'x' },
        ],
      }),
    }),
  );
  assert.deepEqual(r.issues, [
    { kind: 'acceptance_missing', detail: 'AC2' },
    { kind: 'acceptance_unknown', detail: 'AC3' },
    { kind: 'acceptance_not_verified', detail: 'AC1' },
  ]);
  const notMet = checkReport(facts({ report: report({ acceptance: [{ id: 'AC1', status: 'not_met', evidence: 'the test fails' }, { id: 'AC2', status: 'met', evidence: 'x' }] }) }));
  assert.deepEqual(notMet.issues, [{ kind: 'acceptance_not_met', detail: 'AC1' }]);

  // An entry without a status of the contract is a fault of form, and not a report of "not met".
  const formless = checkReport(facts({ report: report({ acceptance: [{ id: 'AC1', met: true }, { id: 'AC2', status: 'met', evidence: 'x' }] }) }));
  assert.deepEqual(kinds(formless.issues), ['invalid']);

  const bare = checkReport(facts({ report: report({ acceptance: [{ id: 'AC1', status: 'met' }, { id: 'AC2', status: 'met', evidence: '  ' }] }) }));
  assert.deepEqual([bare.verdict, bare.notes], ['PASS', [{ kind: 'no_evidence', detail: 'AC1' }, { kind: 'no_evidence', detail: 'AC2' }]]);
});

test('partial work is an issue; blocked and failed are BLOCKED whatever else is said', () => {
  assert.deepEqual(kinds(checkReport(facts({ report: report({ status: 'partial' }) })).issues), ['status_partial']);
  for (const status of ['blocked', 'failed']) {
    const r = checkReport(facts({ changed: [], report: report({ status, head_sha: undefined, changed_files: undefined, acceptance: [{ id: 'AC1', status: 'not_met' }, { id: 'AC2', status: 'not_verified' }] }) }));
    assert.equal(r.verdict, 'BLOCKED');
    assert.equal(r.status, status);
    assert.deepEqual(kinds(r.issues), ['acceptance_not_met', 'acceptance_not_verified']);
  }
});

test('an uncommitted change in the worktree is said, and changes no verdict', () => {
  const r = checkReport(facts({ clean: false }));
  assert.deepEqual([r.verdict, r.notes], ['PASS', [{ kind: 'uncommitted' }]]);
});

test('a report is found in the middle of a reply', () => {
  const r = report({ summary: `a "quoted" word, a } brace and a ${BACKSLASH} backslash` });
  const fence = '```';
  const reply = `Done. The report:\n\n${fence}json\n${JSON.stringify(r, null, 2)}\n${fence}\n\nLet me know {if} anything is unclear.`;
  assert.deepEqual(findReport(reply), { report: r, candidates: 1 });
  assert.deepEqual(findReport(JSON.stringify(r)), { report: r, candidates: 1 });
});

test('the last report of a reply is the one taken', () => {
  const first = report({ status: 'partial' });
  const last = report();
  assert.deepEqual(findReport(`${JSON.stringify(first)}\nand then\n${JSON.stringify(last)}`), { report: last, candidates: 2 });
});

test('a report inside another object, or after braces that never close, is found', () => {
  const r = report();
  assert.deepEqual(findReport(JSON.stringify({ result: r })).report, r);
  assert.deepEqual(findReport(`use { and then ${JSON.stringify(r)}`).report, r);
});

test('text without a report gives none', () => {
  for (const text of ['', 'All done, the tests pass.', '{"ok": true}', '{ not json }', '{{{{', undefined, null]) {
    assert.deepEqual(findReport(text), { report: null, candidates: 0 });
  }
});

// ---------------------------------------------------------------------------
// With a task in its worktree
// ---------------------------------------------------------------------------

function setup(t, label) {
  const sb = createSandbox(t, label);
  const root = makeDemoRepo(sb, sb.join('示範 專案'));
  registerProject(sb.env, { id: 'demo-api', root });
  startTask(sb.env, { taskId: 'DEMO-001', cwd: root, type: 'feature', risk: 'low' });
  const wt = newWorktree(sb.env, { taskId: 'DEMO-001' });
  return { sb, root, wt };
}

function commitIn(sb, dir, files, message = 'feat: change') {
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(dir, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  git(sb, dir, 'add', '.');
  git(sb, dir, 'commit', '-q', '-m', message);
  return git(sb, dir, 'rev-parse', 'HEAD').trim();
}

const CHANGE = {
  'src/due.mjs': 'export const isOverdue = (d, today) => d < today;\n',
  'test/unit/due.test.mjs': "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { isOverdue } from '../../src/due.mjs';\ntest('overdue', () => assert.equal(isOverdue('2026-01-01', '2026-01-02'), true));\n",
};

/** What the demo's implementer would reply for `head`, true to the worktree. */
function demoReport(root, head, over = {}) {
  return {
    schema_version: 1,
    task_id: 'DEMO-001',
    brief_sha256: sha256(readFileSync(path.join(root, 'briefs', 'DEMO-001.json'), 'utf8')),
    agent: { role: 'implementer', tool: 'claude-code' },
    status: 'completed',
    head_sha: head,
    changed_files: Object.keys(CHANGE),
    acceptance: ['AC1', 'AC2', 'AC3'].map((id) => ({ id, status: 'met', evidence: 'unit tests pass' })),
    checks: [{ check: 'unit', result: 'pass' }],
    summary: 'Added due dates.',
    ...over,
  };
}

test('a true report of a task passes against its worktree, and the answer is recorded without names', (t) => {
  const { sb, root, wt } = setup(t, 'report-pass');
  const head = commitIn(sb, wt.path, CHANGE);
  assert.equal(runGate(sb.env, { gate: 'G1', cwd: wt.path, taskId: 'DEMO-001' }).summary.result, 'pass');

  const r = checkTaskReport(sb.env, { taskId: 'DEMO-001', text: `Here is my report.\n${JSON.stringify(demoReport(root, head), null, 2)}` });
  assert.deepEqual([r.verdict, r.head_sha, r.issues, r.notes, r.candidates], ['PASS', head, [], [], 1]);

  const events = readEvents(sb.env).events.filter((e) => e.event === 'agent-report.check');
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].data, { verdict: 'PASS', status: 'completed', head_sha: head, issues: 0, notes: 0 });
  assert.deepEqual([events[0].source, events[0].task_id, events[0].project_id, events[0].worktree], ['orchestrator', 'DEMO-001', 'demo-api', 'DEMO-001']);
});

test('a report that leaves out a file and claims a check that failed is held against the worktree', (t) => {
  const { sb, root, wt } = setup(t, 'report-issues');
  commitIn(sb, wt.path, CHANGE);
  const head = commitIn(sb, wt.path, { 'test/unit/broken.test.mjs': "import { test } from 'node:test';\ntest('x', () => { throw new Error('no'); });\n", '文件/說明 一.md': '# 說明\n' }, 'test: broken');
  assert.equal(runGate(sb.env, { gate: 'G1', cwd: wt.path, taskId: 'DEMO-001' }).summary.result, 'fail');
  writeFileSync(path.join(wt.path, 'src', 'left.mjs'), 'export const left = 1;\n'); // never committed

  const text = JSON.stringify(demoReport(root, head, { changed_files: [...Object.keys(CHANGE), 'test/unit/broken.test.mjs', 'src/left.mjs'], checks: [{ check: 'unit', result: 'pass' }, { check: 'integration', result: 'pass' }] }));
  const r = checkTaskReport(sb.env, { taskId: 'DEMO-001', text });
  assert.equal(r.verdict, 'ISSUES');
  assert.deepEqual(r.issues, [
    { kind: 'files_not_reported', detail: '文件/說明 一.md' },
    { kind: 'files_not_changed', detail: 'src/left.mjs' },
    { kind: 'check_contradicted', detail: 'unit: reported pass, recorded fail' },
  ]);
  assert.deepEqual(r.notes, [{ kind: 'uncommitted' }, { kind: 'check_unverified', detail: 'integration' }]);

  const [event] = readEvents(sb.env).events.filter((e) => e.event === 'agent-report.check');
  assert.deepEqual(event.data, { verdict: 'ISSUES', status: 'completed', head_sha: head, issues: 3, notes: 2, kinds: 'check_contradicted,files_not_changed,files_not_reported' });
  assert.equal(JSON.stringify(event).includes('left.mjs'), false, 'no file name is kept');
});

test('what the kit recorded for a commit: gate steps by kind, and checks recorded outside a gate', (t) => {
  const { sb, wt } = setup(t, 'report-recorded');
  const first = commitIn(sb, wt.path, CHANGE);
  runGate(sb.env, { gate: 'G1', cwd: wt.path, taskId: 'DEMO-001', record: true });
  verifyTask(sb.env, { taskId: 'DEMO-001', check: 'ui', result: 'pass', executor: 'script', sha: first });
  const args = (sha) => ({ projectId: 'demo-api', sha, verifications: [{ check: 'unit', result: 'fail', sha, gate: 'G1', ts: '2999-01-01T00:00:00.000Z' }, { check: 'ui', result: 'pass', sha: first, ts: '2999-01-01T00:00:00.000Z' }] });
  // The gate's own record ("unit" for the whole of G1) is not read as a unit result; its steps are.
  assert.deepEqual(recordedResults(sb.env, args(first)), [{ check: 'lint', result: 'pass' }, { check: 'unit', result: 'pass' }, { check: 'ui', result: 'pass' }]);
  // Another commit has none of it.
  assert.deepEqual(recordedResults(sb.env, args(OTHER)), []);
});

test('the check needs an open task with a worktree', (t) => {
  const sb = createSandbox(t, 'report-guards');
  const root = makeDemoRepo(sb, sb.join('示範 專案'));
  registerProject(sb.env, { id: 'demo-api', root });
  assert.throws(() => checkTaskReport(sb.env, { taskId: 'DEMO-001', text: '{}' }), /has not been started/);
  startTask(sb.env, { taskId: 'DEMO-001', cwd: root, type: 'feature', risk: 'low' });
  assert.throws(() => checkTaskReport(sb.env, { taskId: 'DEMO-001', text: '{}' }), /has no worktree/);
});

test('asdk agent-report check reads the reply from a file or from standard input', (t) => {
  const { sb, root, wt } = setup(t, 'report-cli');
  const head = commitIn(sb, wt.path, CHANGE);
  runGate(sb.env, { gate: 'G1', cwd: wt.path, taskId: 'DEMO-001' });
  const good = JSON.stringify(demoReport(root, head));

  const folder = sb.join('回報 資料夾');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, '回覆 一.txt'), `完成了。\n${good}\n`);
  const fromFile = runAsdk(sb, ['agent-report', 'check', 'DEMO-001', '--file', '回覆 一.txt'], { cwd: folder });
  assert.equal(fromFile.status, 0, fromFile.stderr);
  assert.match(fromFile.stdout, new RegExp(`agent report of DEMO-001 at ${head.slice(0, 12)}: PASS \\(the agent says: completed\\)`));

  const bad = JSON.stringify(demoReport(root, head, { changed_files: ['src/due.mjs'], acceptance: [{ id: 'AC1', status: 'met', evidence: 'x' }] }));
  const fromStdin = runAsdk(sb, ['agent-report', 'check', 'DEMO-001'], { input: bad });
  assert.equal(fromStdin.status, 1);
  assert.match(fromStdin.stdout, /: ISSUES/);
  assert.match(fromStdin.stdout, /issue {2}the change touches a file that changed_files leaves out: test\/unit\/due\.test\.mjs/);
  assert.match(fromStdin.stdout, /issue {2}a criterion of the brief has no entry: AC2/);
  assert.match(fromStdin.stdout, /not a merge decision/);

  const json = runAsdk(sb, ['agent-report', 'check', 'DEMO-001', '--json'], { input: 'nothing here' });
  assert.equal(json.status, 1);
  assert.deepEqual(JSON.parse(json.stdout), { verdict: 'ISSUES', status: null, head_sha: head, issues: [{ kind: 'no_report' }], notes: [], candidates: 0 });

  assert.equal(runAsdk(sb, ['agent-report', 'check', 'DEMO-001', '--file', '沒有 這個檔.txt'], { cwd: folder }).status, 2);
  assert.equal(runAsdk(sb, ['agent-report', 'show', 'DEMO-001']).status, 2);
});
