// Stands in for a headless Claude Code implementer session in the tests: reads the
// prompt, does scripted work in the worktree it was started in, and answers with a
// stream as `claude -p --output-format stream-json` gives one.
//
// FAKE_IMPL_SCRIPT: what each run does, separated by commas; the last one repeats.
//   good          mends the file if it was broken, adds a line, commits, reports truly
//   broken        adds a line that does not parse, commits, reports
//   no-commit     changes nothing and says so in prose
//   no-report     commits and answers in prose
//   wrong-report  commits and reports no changed file
//   report-only   changes nothing and reports the commit as it is
//   denied        changes nothing; the result lists an action it was refused
//   denied-done   as good, with a refused action in the result
//   error         the session ends with is_error
//   hang          does not end (the caller's time limit ends it)
//   mcp           as good, and says an MCP server was loaded
// FAKE_IMPL_STATE: a file that counts the runs. FAKE_IMPL_FILE: the file it changes (default src/todos.mjs).
// FAKE_IMPL_ARGS_FILE: append the arguments and the prompt, one JSON line per run.

import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const LF = String.fromCharCode(10);
const args = process.argv.slice(2);
const prompt = args[args.indexOf('-p') + 1];
const script = (process.env.FAKE_IMPL_SCRIPT ?? 'good').split(',');
const stateFile = process.env.FAKE_IMPL_STATE;
const run = stateFile && existsSync(stateFile) ? Number(readFileSync(stateFile, 'utf8')) : 0;
if (stateFile) writeFileSync(stateFile, String(run + 1));
const mode = script[Math.min(run, script.length - 1)];
if (process.env.FAKE_IMPL_ARGS_FILE) appendFileSync(process.env.FAKE_IMPL_ARGS_FILE, JSON.stringify({ args, prompt, mode, cwd: process.cwd(), env_claudecode: process.env.CLAUDECODE ?? null }) + LF);

if (mode === 'hang') {
  // Waits without a timer the caller could miss: the caller ends the process.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000);
  process.exit(1);
}

const git = (...a) => {
  const r = spawnSync('git', a, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const taskId = /Implement task (\S+) in this worktree/.exec(prompt)[1];
const integration = /to be merged into (\S+)\./.exec(prompt)[1];
const hash = /Its SHA-256, for your report, is ([0-9a-f]{64})/.exec(prompt)[1];
const inPrompt = prompt.includes('--- brief ---') ? prompt.slice(prompt.indexOf('--- brief ---') + 13, prompt.indexOf('--- end of the brief ---')) : null;
const brief = JSON.parse(inPrompt ?? readFileSync(`briefs/${taskId}.json`, 'utf8'));
const file = process.env.FAKE_IMPL_FILE ?? 'src/todos.mjs';
const BROKEN = 'export const broken = ;';

const commits = ['good', 'broken', 'no-report', 'wrong-report', 'denied-done', 'mcp'].includes(mode);
if (commits) {
  const kept = readFileSync(file, 'utf8').split(LF).filter((line) => line !== BROKEN);
  while (kept.length && kept.at(-1) === '') kept.pop();
  kept.push(`// work of run ${run + 1}`);
  if (mode === 'broken') kept.push(BROKEN);
  writeFileSync(file, kept.join(LF) + LF);
  git('add', '-A');
  git('commit', '-q', '-m', `feat: ${taskId} (run ${run + 1})`);
}

const report = () =>
  JSON.stringify({
    schema_version: 1,
    task_id: taskId,
    brief_sha256: hash,
    agent: { role: 'implementer', tool: 'claude-code' },
    status: 'completed',
    head_sha: git('rev-parse', 'HEAD'),
    changed_files: mode === 'wrong-report' ? [] : git('diff', '--name-only', `${integration}...HEAD`).split(LF).filter(Boolean),
    acceptance: brief.acceptance_criteria.map((c) => ({ id: c.id, status: 'met', evidence: 'a test of it passes' })),
    checks: [],
    summary: 'Done.',
  });

let text;
if (mode === 'no-commit') text = 'I read the brief and did not change anything.';
else if (mode === 'no-report') text = 'I committed the work.';
else if (mode === 'denied') text = 'I could not go on: a command I need was refused.';
else text = report();

const denials = mode === 'denied' || mode === 'denied-done' ? [{ tool_name: 'Bash', tool_use_id: 'toolu_1', tool_input: { command: 'npm install left-pad' } }] : [];
const model = args.includes('--model') ? args[args.indexOf('--model') + 1] : 'unknown';
const lines = [
  { type: 'system', subtype: 'init', tools: ['Read', 'Edit', 'Write', 'Bash'], mcp_servers: mode === 'mcp' ? [{ name: 'somebody-elses' }] : [], plugins: [], model: `claude-${model}-test`, claude_code_version: '0.0.0 (fake implementer)' },
  ...(denials.length ? [{ type: 'system', subtype: 'permission_denied', tool_name: 'Bash', tool_use_id: 'toolu_1', tool_input: { command: 'npm install left-pad' } }] : []),
  { type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { seven_day: { utilization: 0.21, resetsAt: 1795500000 } } } },
  {
    type: 'result',
    subtype: mode === 'error' ? 'error_during_execution' : 'success',
    is_error: mode === 'error',
    result: mode === 'error' ? undefined : text,
    total_cost_usd: 0.5,
    num_turns: 12,
    duration_ms: 90000,
    permission_denials: denials,
    modelUsage: { [`claude-${model}-test`]: { inputTokens: 40, outputTokens: 900, cacheReadInputTokens: 9000, cacheCreationInputTokens: 1200 } },
  },
];
for (const line of lines) process.stdout.write(JSON.stringify(line) + LF);
