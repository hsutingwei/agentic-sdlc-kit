// A headless Claude Code session that implements a task in its worktree, started by the kit.
//
// Unlike a sterile run (sterile.mjs) it is a session of the project: the project's
// rules, agents, skills and hooks load, and the session edits files. What stays out
// is the person's own: their settings, their plug-ins, their MCP servers. The
// session is the project's implementer agent itself when the project has one
// (`--agent`), not a session that asks a sub-agent: one layer, not two.
//
// What it may do is said twice, on purpose. `allowed` is what runs without a
// person to ask. `denied` is what a session the kit started never does, whatever
// the project's settings say: the commands of a person, the merge, the push. A
// deny rule matches a command as it is written, so this is a guard rail and not a
// boundary (governance/templates/README.md).
//
// The hooks of the project fire in such a session, so its usage is recorded as
// that of any session in the worktree. The stream gives what was loaded, the
// reply, and the actions the session was refused.

import { spawnSync } from 'node:child_process';
import { windowsFromStreamJson } from './rate-limit.mjs';

const LF = String.fromCharCode(10);
export const IMPLEMENT_TIMEOUT_MS = 20 * 60 * 1000;

/** What an implementer may do without a person to ask, when the project names nothing else. */
export const IMPLEMENT_TOOLS = ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash(node:*)', 'Bash(npm test:*)', 'Bash(git:*)', 'Bash(asdk:*)'];

/** What a session the kit started is never let do: what a person decides, the merge and the flow itself, the push. */
export const IMPLEMENT_DENIED = [
  'Bash(asdk flow approve *)',
  'Bash(asdk flow refuse *)',
  'Bash(asdk flow accept *)',
  'Bash(asdk flow next *)',
  'Bash(asdk flow brief *)',
  'Bash(asdk task verify * --executor human*)',
  'Bash(asdk task end *)',
  'Bash(asdk wt finish *)',
  'Bash(asdk review run *)',
  'Bash(git push *)',
];

/** The person's own settings and MCP servers stay out; the project's and this clone's load. */
export const IMPLEMENT_ARGS = ['--setting-sources', 'project,local', '--strict-mcp-config'];

// What would pick another model or effort than the one asked for, and what says "inside a Claude Code
// session" when the kit itself was started from one. The kit's own variables stay: the session's hooks
// and the `asdk` it runs write to the same records.
const DROPPED = /^(CLAUDECODE$|CLAUDE_CODE_|ANTHROPIC_(MODEL|SMALL_FAST_MODEL|DEFAULT_[A-Z]+_MODEL)$)/i;

export function implementerEnv(env) {
  const out = {};
  for (const [key, value] of Object.entries(env)) if (!DROPPED.test(key)) out[key] = value;
  return out;
}

/** The arguments of one implementer session, after the executable's own. */
export function implementerArgs({ prompt, model, effort, agent = null, allowed = IMPLEMENT_TOOLS, denied = IMPLEMENT_DENIED }) {
  const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose', ...IMPLEMENT_ARGS, '--permission-mode', 'acceptEdits', '--allowedTools', allowed.join(','), '--disallowedTools', denied.join(',')];
  if (agent) args.push('--agent', agent);
  if (model) args.push('--model', model);
  if (effort) args.push('--effort', effort);
  return args;
}

const short = (text, max) => (text.length > max ? `${text.slice(0, max)} …` : text);

/**
 * What a stream says: what was loaded, every result (a session that went on after a
 * background task has more than one), and the actions that were refused, each once.
 */
export function readImplementerStream(text) {
  let init = null;
  const results = [];
  const denied = new Map();
  let unnamed = 0;
  const refuse = (d) => {
    const input = d?.tool_input ?? d?.input ?? {};
    const what = typeof input.command === 'string' ? input.command : typeof input.file_path === 'string' ? input.file_path : '';
    const said = short(`${d?.tool_name ?? d?.tool ?? 'a tool'}${what ? `: ${what.split(LF).join(' ')}` : ''}`, 160);
    denied.set(d?.tool_use_id ?? `unnamed-${++unnamed}`, said);
  };
  for (const line of String(text).split(LF)) {
    if (!line.trim().startsWith('{')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.type === 'system' && o.subtype === 'init') init ??= o;
    else if (o.type === 'system' && o.subtype === 'permission_denied') refuse(o);
    else if (o.type === 'result') {
      results.push(o);
      for (const d of Array.isArray(o.permission_denials) ? o.permission_denials : []) refuse(d);
    }
  }
  return { init, results, denials: [...denied.values()] };
}

/**
 * Runs one implementer session in `cwd` and reads its stream.
 * @returns {{ ok: boolean, problem?: string, text?: string, exit: number | null, timed_out: boolean, wall_ms: number,
 *             cost_usd?: number, num_turns?: number, denials: string[], stream: string,
 *             loaded?: { tools: number, mcp_servers: number, plugins: number, version?: string, model?: string },
 *             windows: object[] | null }}
 */
export function runImplementer({ claude, cwd, prompt, model, effort, agent = null, allowed, denied, env = process.env, timeoutMs = IMPLEMENT_TIMEOUT_MS }) {
  const args = [...claude.args, ...implementerArgs({ prompt, model, effort, agent, allowed, denied })];
  const t0 = Date.now();
  const r = spawnSync(claude.command, args, { cwd, env: implementerEnv(env), encoding: 'utf8', timeout: timeoutMs, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  const stream = r.stdout ?? '';
  const { init, results, denials } = readImplementerStream(stream);
  const base = { exit: r.status, timed_out: r.error?.code === 'ETIMEDOUT', wall_ms: Date.now() - t0, windows: windowsFromStreamJson(stream), denials, stream };
  if (r.error && !base.timed_out) return { ...base, ok: false, problem: `could not start ${claude.command}: ${r.error.message}` };
  const loaded = init
    ? {
        tools: Array.isArray(init.tools) ? init.tools.length : 0,
        mcp_servers: Array.isArray(init.mcp_servers) ? init.mcp_servers.length : 0,
        plugins: Array.isArray(init.plugins) ? init.plugins.length : 0,
        version: init.claude_code_version,
        model: init.model,
      }
    : undefined;
  if (base.timed_out) return { ...base, loaded, ok: false, problem: `the session did not end within ${Math.round(timeoutMs / 1000)} s` };
  const last = results.at(-1);
  if (!last) return { ...base, loaded, ok: false, problem: `the output had no result (exit ${r.status}): ${short((r.stderr || stream).trim(), 300)}` };
  const turns = results.reduce((n, o) => n + (typeof o.num_turns === 'number' ? o.num_turns : 0), 0);
  const out = { ...base, loaded, ok: !results.some((o) => o.is_error === true) && typeof last.result === 'string', text: typeof last.result === 'string' ? last.result : undefined, cost_usd: last.total_cost_usd, num_turns: turns };
  if (!out.ok) out.problem = `the session ended with an error (${last.subtype ?? 'unknown'})`;
  // The person's MCP servers stay out; one that loaded says the session is not what was asked for.
  else if (loaded && loaded.mcp_servers > 0) {
    out.ok = false;
    out.problem = `${loaded.mcp_servers} MCP server(s) were loaded: the session is not the one the kit asked for`;
  }
  return out;
}
