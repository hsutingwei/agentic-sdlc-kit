// After the runs: every run's agent report against the commit the run left.
//
// The runs keep their streams, their repositories and their own metrics, so the
// kit's report check (orchestration/lib/report-check.mjs) can be run on them
// long after, with nobody's subscription: how often does what an agent reports
// disagree with what is there? The check was written after the runs of E1, E2
// and E3 and changes none of their results; nothing is written into a run's
// folder. Which run and which file stay in the experiment folder
// (analysis/report-checks.csv); only counts are published.
//
// The report is the implementer's own reply where the stream has it (the result
// of the session's Agent call), and else the session's last reply, which may be
// the same report typed again.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadSchema } from '../../../core/validate.mjs';
import { loadTaskRecords } from '../../../collector/lib/tasks.mjs';
import { readBrief } from '../../../governance/gate/brief.mjs';
import { changedPaths } from '../../../governance/gate/risk.mjs';
import { checkReport, ISSUE_KINDS, NOTE_KINDS, recordedResults, VERDICTS } from '../../../orchestration/lib/report-check.mjs';
import { findReport } from '../../../orchestration/lib/report-text.mjs';
import { runDir } from './plan.mjs';
import { committedRuns, reviewBase } from './retro.mjs';
import { readStream } from './run.mjs';

export const REPORT_SOURCES = ['sub-agent', 'session', 'none'];
export const REPORT_CHECK_COLUMNS = ['run', 'task', 'profile', 'arm', 'attempts', 'report_from', 'verdict', 'status', 'issues', 'notes', 'issue_kinds', 'note_kinds', 'form_fault', 'checks_form', 'extra_fields', 'entries_without_status'];
/** How a report lists its checks: as the contract says, as plain sentences, as objects without the contract's `check`, some other way, or not at all. */
export const CHECKS_FORMS = ['contract', 'sentences', 'objects', 'other', 'absent'];

const AGENT_TOOLS = new Set(['Agent', 'Task']);
const LF = String.fromCharCode(10);
const textOf = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join(LF) : '');

const CONTRACT = loadSchema('agent-report');
const FIELDS = new Set(Object.keys(CONTRACT.properties));
const CHECK_KINDS = CONTRACT.$defs.automated_check.enum;
const CHECK_RESULTS = CONTRACT.properties.checks.items.properties.result.enum;
const ACCEPTANCE_STATUS = CONTRACT.properties.acceptance.items.properties.status.enum;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Where a report leaves the contract's form, counted over the whole report: the
 * validator names only the first fault it meets.
 * @returns {{ checks_form: string, extra_fields: number, entries_without_status: number }}
 */
export function formOf(report) {
  const checks = report.checks;
  let form = 'other';
  if (checks === undefined) form = 'absent';
  else if (Array.isArray(checks) && checks.every((c) => isObject(c) && CHECK_KINDS.includes(c.check) && CHECK_RESULTS.includes(c.result))) form = 'contract';
  else if (Array.isArray(checks) && checks.every((c) => typeof c === 'string')) form = 'sentences';
  else if (Array.isArray(checks) && checks.every((c) => isObject(c) && c.check === undefined)) form = 'objects';
  return {
    checks_form: form,
    extra_fields: Object.keys(report).filter((k) => !FIELDS.has(k)).length,
    entries_without_status: (Array.isArray(report.acceptance) ? report.acceptance : []).filter((a) => !isObject(a) || !ACCEPTANCE_STATUS.includes(a.status)).length,
  };
}

/**
 * The agent report in a session's stream.
 * @returns {{ report: object | null, from: 'sub-agent' | 'session' | 'none' }}
 */
export function reportInStream(stream) {
  const calls = new Set();
  let fromAgent = null;
  let fromSession = null;
  for (const line of stream.split(LF)) {
    if (!line.trim()) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const content = Array.isArray(o.message?.content) ? o.message.content : [];
    // Only the session's own calls: what a sub-agent started is its own business.
    if (o.type === 'assistant' && !o.parent_tool_use_id) {
      for (const c of content) if (c?.type === 'tool_use' && AGENT_TOOLS.has(c.name)) calls.add(c.id);
    } else if (o.type === 'user' && !o.parent_tool_use_id) {
      for (const c of content) if (c?.type === 'tool_result' && calls.has(c.tool_use_id)) fromAgent = findReport(textOf(c.content)).report ?? fromAgent;
    } else if (o.type === 'result') {
      fromSession = findReport(typeof o.result === 'string' ? o.result : '').report ?? fromSession;
    }
  }
  if (fromAgent) return { report: fromAgent, from: 'sub-agent' };
  if (fromSession) return { report: fromSession, from: 'session' };
  return { report: null, from: 'none' };
}

/** The report of a run's last attempt, checked against the commit the run left. */
export function reportCheckOfRun(dir, state, { baseEnv = process.env } = {}) {
  const folder = runDir(dir, state.run);
  const repo = path.join(folder, 'demo-api');
  // Reading only: the run's own metrics, and no shim or temp folder made in a finished run.
  const env = { ...baseEnv, AGENTIC_METRICS_HOME: path.join(folder, 'metrics') };
  const head = state.head_sha;
  const base = reviewBase(repo, env, head);
  const attempts = state.attempts?.length ?? 1;
  const { report, from } = reportInStream(readStream(dir, state.run, attempts));
  const record = loadTaskRecords(env).get(state.task);
  const result = checkReport({
    taskId: state.task,
    report,
    brief: readBrief(env, { repo, ref: base, taskId: state.task }),
    head,
    changed: changedPaths(repo, env, { base, head }),
    results: record ? recordedResults(env, { projectId: record.project_id, sha: head, verifications: record.verifications }) : [],
  });
  return { run: state.run, task: state.task, attempts, report_from: from, ...(report ? formOf(report) : { checks_form: null, extra_fields: null, entries_without_status: null }), ...result };
}

/** One row per run that left a commit, in the order of the runs, with the run's profile and arm. */
export function reportChecks(dir, { baseEnv = process.env } = {}) {
  return committedRuns(dir).map((state) => ({ profile: state.profile ?? null, arm: state.arm ?? null, ...reportCheckOfRun(dir, state, { baseEnv }) }));
}

const countBy = (rows, pick, keys) => Object.fromEntries(keys.map((k) => [k, rows.filter((r) => pick(r) === k).length]));
const runsWith = (rows, field, kinds) => Object.fromEntries(Object.keys(kinds).map((k) => [k, rows.filter((r) => r[field].some((i) => i.kind === k)).length]));

/** Counts over the rows: how many runs have each verdict, each source, each kind of issue and note. */
export function summarizeReportChecks(rows) {
  const groups = (field) => {
    const names = [...new Set(rows.map((r) => r[field]).filter((v) => v !== null))].sort();
    return Object.fromEntries(names.map((n) => [n, { runs: rows.filter((r) => r[field] === n).length, ...countBy(rows.filter((r) => r[field] === n), (r) => r.verdict, VERDICTS) }]));
  };
  return {
    runs: rows.length,
    verdicts: countBy(rows, (r) => r.verdict, VERDICTS),
    // A report that is not in the contract's form is an issue by itself; this is what is left without it.
    apart_from_form: countBy(rows, apartFromForm, VERDICTS),
    // Counted over every report, whatever fault the validator named first.
    form: {
      checks: countBy(rows, (r) => r.checks_form, CHECKS_FORMS),
      extra_fields: rows.filter((r) => r.extra_fields > 0).length,
      entries_without_status: rows.filter((r) => r.entries_without_status > 0).length,
    },
    report_from: countBy(rows, (r) => r.report_from, REPORT_SOURCES),
    issues: runsWith(rows, 'issues', ISSUE_KINDS),
    notes: runsWith(rows, 'notes', NOTE_KINDS),
    by_profile: groups('profile'),
    by_arm: groups('arm'),
  };
}

const kindsOf = (items) => [...new Set(items.map((i) => i.kind))].sort().join(' ');
const apartFromForm = (r) => (r.verdict === 'ISSUES' && r.issues.every((i) => i.kind === 'invalid') ? 'PASS' : r.verdict);

/** Writes analysis/report-checks.csv in the experiment folder and returns the rows and the counts. */
export function writeReportChecks(dir, { baseEnv = process.env } = {}) {
  const rows = reportChecks(dir, { baseEnv });
  const out = path.join(dir, 'analysis');
  mkdirSync(out, { recursive: true });
  const file = path.join(out, 'report-checks.csv');
  const cell = (v) => (v === null || v === undefined ? '' : String(v));
  const lines = [REPORT_CHECK_COLUMNS.join(',')];
  for (const r of rows) {
    // The first fault of form, as the contract's validator words it: a place in the report, none of its text.
    const fault = r.issues.find((i) => i.kind === 'invalid')?.detail ?? '';
    const flat = { ...r, issues: r.issues.length, notes: r.notes.length, issue_kinds: kindsOf(r.issues), note_kinds: kindsOf(r.notes), form_fault: fault.split(',').join(' ') };
    lines.push(REPORT_CHECK_COLUMNS.map((c) => cell(flat[c])).join(','));
  }
  writeFileSync(file, `${lines.join(LF)}${LF}`);
  return { rows, summary: summarizeReportChecks(rows), file };
}
