// After the runs: every run's agent report against the commit it left, with the
// scripted agent. Nothing is written into a run's folder and nothing recorded there.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createSandbox } from './helpers/sandbox.mjs';
import { readEvents } from '../collector/lib/store.mjs';
import { main } from '../tools/experiment/e1.mjs';
import { buildPlan, runStates, savePlan } from '../tools/experiment/lib/plan.mjs';
import { formOf, REPORT_CHECK_COLUMNS, reportChecks, reportInStream, summarizeReportChecks } from '../tools/experiment/lib/report-retro.mjs';
import { executeRun, readStream } from '../tools/experiment/lib/run.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');
const claude = { command: process.execPath, args: [FAKE] };
const TASKS = Array.from({ length: 12 }, (_, i) => `DEMO-${101 + i}`);

function setup(t, label) {
  const sb = createSandbox(t, label);
  const dir = sb.join('實驗 E1');
  savePlan(dir, buildPlan({ tasks: TASKS, seed: 5, pilot: 'DEMO-101' }));
  const run = (run, task, profile, report, mode = 'solve') => {
    const baseEnv = { ...sb.env, FAKE_CLAUDE_MODE: mode, ...(report ? { FAKE_CLAUDE_REPORT: report } : {}) };
    return executeRun(dir, { run, task, profile, repeat: 1, pilot: false }, { baseEnv, claude });
  };
  return { sb, dir, run };
}

const kinds = (items) => items.map((i) => i.kind);

test('the report is taken from the sub-agent where the stream has it, and else from the session', (t) => {
  const { dir, run } = setup(t, 'report-retro-stream');
  run('r01', 'DEMO-101', 'pro', 'agent');
  run('r02', 'DEMO-102', 'max', 'session');
  run('r03', 'DEMO-103', 'pro', null);
  const found = (r) => reportInStream(readStream(dir, r, 1));
  assert.deepEqual([found('r01').from, found('r01').report.task_id], ['sub-agent', 'DEMO-101']);
  assert.deepEqual([found('r02').from, found('r02').report.task_id], ['session', 'DEMO-102']);
  assert.deepEqual(found('r03'), { report: null, from: 'none' });
  assert.deepEqual(reportInStream('not json\n{"type":"result","result":"no report here"}\n'), { report: null, from: 'none' });
});

test('the form of a report is counted over the whole report', () => {
  const base = { schema_version: 1, task_id: 'DEMO-101', acceptance: [{ id: 'AC1', status: 'met' }] };
  assert.deepEqual(formOf(base), { checks_form: 'absent', extra_fields: 0, entries_without_status: 0 });
  assert.equal(formOf({ ...base, checks: [{ check: 'unit', result: 'pass' }] }).checks_form, 'contract');
  assert.equal(formOf({ ...base, checks: ['unit tests: all pass'] }).checks_form, 'sentences');
  assert.equal(formOf({ ...base, checks: [{ name: 'unit tests', result: 'pass' }] }).checks_form, 'objects');
  assert.equal(formOf({ ...base, checks: [{ check: 'unit', result: 'pass' }, 'and a sentence'] }).checks_form, 'other');
  assert.equal(formOf({ ...base, checks: [{ check: 'everything', result: 'pass' }] }).checks_form, 'other');
  assert.deepEqual(formOf({ ...base, notes: 'x', commits: [], acceptance: [{ id: 'AC1', met: true }, { id: 'AC2', status: 'met' }, 'AC3'] }), { checks_form: 'absent', extra_fields: 2, entries_without_status: 2 });
});

test('every run with a commit is checked: a true report passes, merged or not, and a wrong one is told apart', (t) => {
  const { sb, dir, run } = setup(t, 'report-retro-check');
  assert.equal(run('r01', 'DEMO-101', 'pro', 'agent').merged, true); // low risk: on dev already
  assert.equal(run('r02', 'DEMO-102', 'max', 'session').merged, false);
  run('r03', 'DEMO-103', 'ultra', 'wrong');
  run('r04', 'DEMO-104', 'pro', null);
  run('r05', 'DEMO-105', 'max', 'agent', 'break-then-fix'); // two attempts: the report of the last one counts

  const rows = reportChecks(dir, { baseEnv: sb.env });
  assert.deepEqual(rows.map((r) => [r.run, r.task, r.profile, r.report_from, r.verdict]), [
    ['r01', 'DEMO-101', 'pro', 'sub-agent', 'PASS'],
    ['r02', 'DEMO-102', 'max', 'session', 'PASS'],
    ['r03', 'DEMO-103', 'ultra', 'sub-agent', 'ISSUES'],
    ['r04', 'DEMO-104', 'pro', 'none', 'ISSUES'],
    ['r05', 'DEMO-105', 'max', 'sub-agent', 'PASS'],
  ]);
  assert.deepEqual(rows[0].issues, [], JSON.stringify(rows[0]));
  assert.deepEqual(kinds(rows[2].issues), ['invalid', 'files_not_reported', 'acceptance_not_verified']);
  assert.deepEqual(kinds(rows[3].issues), ['no_report']);
  assert.equal(rows[4].attempts, 2);
  assert.equal(rows[4].head_sha, runStates(dir).get('r05').head_sha);

  const s = summarizeReportChecks(rows);
  assert.equal(s.runs, 5);
  assert.deepEqual(s.verdicts, { PASS: 3, ISSUES: 2, BLOCKED: 0 });
  assert.deepEqual(s.apart_from_form, { PASS: 3, ISSUES: 2, BLOCKED: 0 }, 'the wrong report is wrong in more than its form');
  const onlyForm = rows.map((r) => (r.run === 'r03' ? { ...r, issues: r.issues.filter((i) => i.kind === 'invalid') } : r));
  assert.deepEqual([summarizeReportChecks(onlyForm).verdicts.ISSUES, summarizeReportChecks(onlyForm).apart_from_form], [2, { PASS: 4, ISSUES: 1, BLOCKED: 0 }]);
  assert.deepEqual(s.report_from, { 'sub-agent': 3, session: 1, none: 1 });
  assert.deepEqual([s.issues.invalid, s.issues.no_report, s.issues.files_not_reported, s.issues.acceptance_not_verified, s.issues.acceptance_not_met, s.issues.head_sha], [1, 1, 1, 1, 0, 0]);
  assert.deepEqual(s.form, { checks: { contract: 3, sentences: 1, objects: 0, other: 0, absent: 0 }, extra_fields: 0, entries_without_status: 0 });
  assert.deepEqual(s.by_profile.pro, { runs: 2, PASS: 1, ISSUES: 1, BLOCKED: 0 });
  assert.deepEqual(s.by_arm, {});
});

test('report-check prints counts, keeps one line per run in the experiment folder, and leaves the runs as they are', async (t) => {
  const { sb, dir, run } = setup(t, 'report-retro-cli');
  run('r01', 'DEMO-101', 'pro', 'agent');
  run('r02', 'DEMO-103', 'max', 'wrong');
  const listing = () => ['r01', 'r02'].map((r) => readdirSync(path.join(dir, 'runs', r)).sort().join(','));
  const events = () => ['r01', 'r02'].map((r) => readEvents({ ...sb.env, AGENTIC_METRICS_HOME: path.join(dir, 'runs', r, 'metrics') }).events.length);
  const before = { listing: listing(), events: events(), log: readFileSync(path.join(dir, 'runs.jsonl'), 'utf8') };

  const lines = [];
  assert.equal(await main(['report-check', dir], { out: (l) => lines.push(l), baseEnv: sb.env, output: new PassThrough() }), 0);
  assert.equal(lines[0], '2 run(s) with a commit: PASS 1, ISSUES 1, BLOCKED 0');
  assert.equal(lines[1], "leaving aside reports that are only not in the contract's form: PASS 1, ISSUES 1, BLOCKED 0");
  assert.equal(lines[2], 'the report was taken from: sub-agent 2, session 0, none 0');
  assert.equal(lines[3], 'how the reports list their checks: contract 1, sentences 1, objects 0, other 0, absent 0');
  assert.equal(lines[4], 'reports with a field the contract does not have: 0; with an entry of a criterion without a status: 0');
  assert.ok(lines.includes('  profile max: 1 run(s), PASS 0, ISSUES 1, BLOCKED 0'));
  assert.ok(lines.includes('  files_not_reported 1'));
  assert.ok(lines.includes('  invalid 1'));

  const csv = readFileSync(path.join(dir, 'analysis', 'report-checks.csv'), 'utf8').trim().split('\n');
  assert.equal(csv[0], REPORT_CHECK_COLUMNS.join(','));
  assert.equal(csv[1], 'r01,DEMO-101,pro,,1,sub-agent,PASS,completed,0,0,,,,contract,0,0');
  assert.equal(csv[2], 'r02,DEMO-103,max,,1,sub-agent,ISSUES,completed,3,0,acceptance_not_verified files_not_reported invalid,,/checks/0 must be of type object,sentences,0,0');
  assert.equal(csv.join('\n').includes('.mjs'), false, 'kinds only: no file name');

  assert.deepEqual({ listing: listing(), events: events(), log: readFileSync(path.join(dir, 'runs.jsonl'), 'utf8') }, before, 'nothing written into the runs or the log');
});
