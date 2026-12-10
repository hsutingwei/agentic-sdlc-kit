import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSchema, validateContract } from '../core/validate.mjs';
import { referencedPaths } from '../governance/gate/checks.mjs';
import { factsFrom, findFacts, renderFacts, settingsOf, withFacts } from '../governance/init/facts.mjs';
import { checkReport } from '../orchestration/lib/report-check.mjs';
import { findReport } from '../orchestration/lib/report-text.mjs';
import { createSandbox, runNode } from './helpers/sandbox.mjs';

const DEMO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'examples', 'demo-api');

test('demo-api passes its own test suite', (t) => {
  const sb = createSandbox(t, 'demo-suite');
  // The default reporter differs between Node versions; ask for TAP explicitly.
  const r = runNode('--test', ['--test-reporter=tap'], { cwd: DEMO, env: sb.env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /# pass [1-9]/);
  assert.match(r.stdout, /# fail 0/);
});

test('every demo brief is a valid task-brief', () => {
  const dir = path.join(DEMO, 'briefs');
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length > 0);
  for (const f of files) {
    const brief = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
    assert.deepEqual(validateContract('task-brief', brief).errors, [], f);
    assert.equal(`${brief.task_id}.json`, f);
  }
});

test('the implementer agent is read-limited to the tools it needs', () => {
  const text = readFileSync(path.join(DEMO, '.claude', 'agents', 'implementer.md'), 'utf8');
  const front = /^---\n([\s\S]*?)\n---/.exec(text.replace(/\r\n/g, '\n'))[1];
  assert.match(front, /^name: implementer$/m);
  assert.match(front, /^tools: Read, Edit, Write, Grep, Glob, Bash$/m);
  assert.match(front, /^model: \S+$/m);
});

test('demo-api carries the governance templates, with only the project notes filled in', () => {
  const TEMPLATES = path.join(DEMO, '..', '..', 'governance', 'templates');
  const read = (...p) => readFileSync(path.join(...p), 'utf8').replace(/\r\n/g, '\n');
  // The facts are the project's own; every other line above the notes is the template's.
  const shared = (text) => {
    const rules = withFacts(text, '');
    return rules.slice(0, rules.indexOf('## Project notes'));
  };
  assert.equal(shared(read(DEMO, 'AGENTS.md')), shared(read(TEMPLATES, 'AGENTS.md')));
  assert.match(shared(read(TEMPLATES, 'AGENTS.md')), /## Tasks/);
  assert.doesNotMatch(read(DEMO, 'AGENTS.md'), /<!-- Replace with/);
  assert.equal(read(DEMO, 'CLAUDE.md'), '@AGENTS.md\n');
  assert.deepEqual(JSON.parse(read(DEMO, '.claude', 'settings.json')), JSON.parse(read(TEMPLATES, 'settings.json')));
  // What a person decides in the flow of a task is denied to an agent, as it usually writes the command.
  const deny = JSON.parse(read(TEMPLATES, 'settings.json')).permissions.deny;
  for (const sub of ['approve', 'refuse', 'accept']) assert.ok(deny.includes(`Bash(asdk flow ${sub} *)`), sub);
  assert.ok(deny.includes('Bash(asdk task verify * --executor human*)'));
});

test('the project facts in the demo are what its settings say, and say nothing twice', () => {
  const text = readFileSync(path.join(DEMO, 'AGENTS.md'), 'utf8');
  const at = findFacts(text);
  assert.equal(text.slice(at.from, at.to), renderFacts(settingsOf(DEMO)), 'run "asdk doctor --fix" in a copy of the demo, or write the facts again');
  const facts = factsFrom(settingsOf(DEMO));
  assert.deepEqual(facts.slice(0, 3).map((line) => line.split(/ {2,}/)[0]), ['project', 'integration', 'gate G1']);
  assert.ok(facts.some((line) => /^merge medium +gate G2, as many reviews by an agent or a person as the task's profile sets/.test(line)));
  assert.ok(facts.some((line) => /^risk high +\.asdk\/\*\*, /.test(line)));
  // What the settings say is not said again by hand below the facts.
  const notes = text.slice(at.to);
  for (const said of ['G1', 'G2', 'medium', 'src/server.mjs']) assert.equal(notes.includes(said), false, `the notes say "${said}" again`);
});

test('demo-api carries the verify skill template unchanged', () => {
  const read = (...p) => readFileSync(path.join(...p), 'utf8').replace(/\r\n/g, '\n');
  const skill = ['.claude', 'skills', 'verify', 'SKILL.md'];
  assert.equal(read(DEMO, ...skill), read(DEMO, '..', '..', 'governance', 'templates', 'skills', 'verify', 'SKILL.md'));
  assert.match(read(DEMO, ...skill), /^---\nname: verify\ndescription: .+\nallowed-tools: .+\n---\n/);
});

// E1 to E3: 153 of 154 agent reports listed their checks in a form of their own,
// because the instructions named `checks` and gave no form. What the agent is told
// and what the contract says are held together here.

const CONTRACT = loadSchema('agent-report');
const CHECK_KINDS = CONTRACT.$defs.automated_check.enum;
const CHECK_RESULTS = CONTRACT.properties.checks.items.properties.result.enum;
const CRITERION_STATUS = CONTRACT.properties.acceptance.items.properties.status.enum;
const REPORT_STATUS = CONTRACT.properties.status.enum;
const named = (text, word) => text.includes('`' + word + '`');

test('the report the implementer is shown is a valid agent report, with checks the kit can compare', () => {
  const text = readFileSync(path.join(DEMO, '.claude', 'agents', 'implementer.md'), 'utf8');
  const { report, candidates } = findReport(text);
  assert.equal(candidates, 1, 'one example, so that it cannot disagree with another');
  assert.deepEqual(validateContract('agent-report', report).errors, []);

  // It is a report of the demo's own brief, and passes the kit's check when what it says is so.
  const briefText = readFileSync(path.join(DEMO, 'briefs', `${report.task_id}.json`), 'utf8');
  const brief = JSON.parse(briefText);
  assert.ok(report.acceptance.every((a) => brief.acceptance_criteria.some((c) => c.id === a.id)));
  const whole = { ...report, brief_sha256: createHash('sha256').update(briefText, 'utf8').digest('hex'), acceptance: brief.acceptance_criteria.map((c) => ({ id: c.id, status: 'met', evidence: 'seen' })) };
  const checked = checkReport({
    taskId: report.task_id,
    report: whole,
    brief: { text: briefText, brief },
    head: report.head_sha,
    changed: report.changed_files,
    results: report.checks.map((c) => ({ check: c.check, result: 'pass' })),
  });
  assert.deepEqual([checked.verdict, checked.issues, checked.notes], ['PASS', [], []]);
  assert.ok(report.checks.length >= 2);

  // Every word the contract allows is named, outside the example too.
  const fence = '```';
  const prose = text.split(fence).filter((_, i) => i % 2 === 0).join('');
  for (const word of [...CHECK_KINDS, ...CHECK_RESULTS, ...CRITERION_STATUS, ...REPORT_STATUS]) assert.ok(named(prose, word), `implementer.md does not name ${word}`);
  for (const field of Object.keys(report)) assert.ok(field in CONTRACT.properties);
  for (const optional of ['risks', 'follow_ups']) assert.ok(named(prose, optional));
});

test('the agent rules name the form of a check as the contract has it', () => {
  for (const dir of [DEMO, path.join(DEMO, '..', '..', 'governance', 'templates')]) {
    const text = readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    const reporting = text.slice(text.indexOf('## Reporting'), text.indexOf('## Project notes'));
    assert.ok(reporting.length > 0);
    for (const word of ['check', 'result', 'command', ...CHECK_KINDS, ...CHECK_RESULTS, ...CRITERION_STATUS, ...REPORT_STATUS]) assert.ok(named(reporting, word), `AGENTS.md does not name ${word}`);
  }
});

test('the paths the implementer is told about exist in the demo', () => {
  const text = readFileSync(path.join(DEMO, '.claude', 'agents', 'implementer.md'), 'utf8');
  const refs = referencedPaths(text).map((r) => r.path);
  assert.ok(refs.includes('test/unit') && refs.includes('test/integration'));
  for (const ref of refs) assert.ok(existsSync(path.join(DEMO, ref)), `${ref} does not exist in the demo`);
});
