// asdk agent-report check <ID> [--file <path>] [--json]
//
// Checks the report an agent handed back against the task's worktree: the reply
// comes from --file, or from standard input. Exit 0 for PASS, 1 for ISSUES or
// BLOCKED.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from '../../core/cli.mjs';
import { usageError } from '../../core/errors.mjs';
import { checkTaskReport, ISSUE_KINDS, NOTE_KINDS } from '../lib/report-check.mjs';

const USAGE = 'asdk agent-report check <ID> [--file <path>] [--json]   (without --file the reply is read from standard input)';

async function readStdin(stdin = process.stdin) {
  if (stdin.isTTY) throw usageError(`the agent's reply is expected on standard input, or in --file\nusage: ${USAGE}`);
  let text = '';
  stdin.setEncoding('utf8');
  for await (const chunk of stdin) text += chunk;
  return text;
}

export async function runAgentReport(argv, { env, cwd, out }) {
  const [sub, ...rest] = argv;
  if (sub !== 'check') throw usageError(`usage: ${USAGE}`);
  const { values, positionals } = parse(rest, { file: { type: 'string' }, json: { type: 'boolean' } }, { positionals: 1, usage: USAGE });
  if (positionals.length !== 1) throw usageError(`usage: ${USAGE}`);
  const taskId = positionals[0];

  let text;
  if (values.file !== undefined) {
    const file = path.resolve(cwd, values.file);
    if (!existsSync(file)) throw usageError(`${values.file} does not exist`);
    text = readFileSync(file, 'utf8');
  } else {
    text = await readStdin();
  }

  const result = checkTaskReport(env, { taskId, text });
  if (values.json) out(JSON.stringify(result));
  else {
    out(`agent report of ${taskId}${result.head_sha ? ` at ${result.head_sha.slice(0, 12)}` : ''}: ${result.verdict}${result.status ? ` (the agent says: ${result.status})` : ''}`);
    for (const i of result.issues) out(`  issue  ${ISSUE_KINDS[i.kind]}${i.detail ? `: ${i.detail}` : ''}`);
    for (const n of result.notes) out(`  note   ${NOTE_KINDS[n.kind]}${n.detail ? `: ${n.detail}` : ''}`);
    if (result.candidates > 1) out(`  note   the reply holds ${result.candidates} reports; the last one was checked`);
    if (result.verdict !== 'PASS') out('This is a report check, not a merge decision: the gate, the scope check and the reviews decide that.');
  }
  return result.verdict === 'PASS' ? 0 : 1;
}
