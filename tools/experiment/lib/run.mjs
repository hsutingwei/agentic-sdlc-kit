// One run: a fresh demo repository, the task's starting point, the profile, a
// headless Claude Code session in the task worktree, then `wt finish`. When that
// does not merge because the gate failed or because a changed file is outside the
// brief's scope, the agent gets one retry with what `wt finish` said; a run that
// is still refused then is an escalation.
//
// In a plan with arms, a run of the pack's arm differs in two things only: the
// pack's folder is given to Claude Code for that session, and the pack's entry
// command stands before every prompt. The prompt itself, the allowed tools, the
// time limit and the retry are the same. What each session loaded and started is
// read from its stream, and a run that did not start as its arm says is not a
// run of that arm: it ends as `failed` and is not counted. The same holds, in
// every experiment, for a run whose stream shows that it reached the kit's own
// folder or the other runs (reach.mjs).
//
// What the agent and the person do is recorded by the kit itself in the run's
// own metrics folder; this module only drives the steps and appends to the
// experiment log. Prompts and answers stay in the run folder (agent-<n>.jsonl)
// and are never copied into the repository.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git } from '../../../core/git.mjs';
import { applyToAgents } from '../../../adapters/claude-code/agents.mjs';
import { windowsFromStreamJson } from '../../../adapters/claude-code/rate-limit.mjs';
import { changePlan, recordSnapshot } from '../../../collector/lib/quota.mjs';
import { loadConfig, saveConfig } from '../../../collector/lib/registry.mjs';
import { escalateTask, startTask } from '../../../collector/lib/tasks.mjs';
import { finishWorktree, newWorktree } from '../../../orchestration/lib/worktree.mjs';
import { loadProfiles, resolveRole } from '../../../governance/profiles/profiles.mjs';
import { claudeArgs } from '../../../governance/profiles/profiles.mjs';
import { setupDemo } from '../../lib/demo.mjs';
import { loadTask, prepareBase } from './catalogue.mjs';
import { KIT, kitCopyAsdk, makeKitCopy } from './kitcopy.mjs';
import { configFilesPresent, loadedPlugins, packArgs, packLoaded, packPrompt, publicPack } from './pack.mjs';
import { logRun, PACK_ARM, PLAN_OF, runDir } from './plan.mjs';
import { pathWithout, reachFault, reachOf, valueNames } from './reach.mjs';

export const ALLOWED_TOOLS = 'Read,Edit,Write,Glob,Grep,Agent,Bash(node:*),Bash(git:*),Bash(asdk:*)';
// The person's own Claude Code settings (permissions, plugins) and MCP servers stay out of the
// runs; the demo's project and local settings, agents, skills and hooks still load.
export const ISOLATION_ARGS = ['--setting-sources', 'project,local', '--strict-mcp-config'];

/** What the run was made with: the Claude Code version and the kit commit. */
export function versions(claude, env) {
  const v = spawnSync(claude.command, [...claude.args, '--version'], { env, encoding: 'utf8', timeout: 30000, windowsHide: true });
  const kit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: KIT, encoding: 'utf8', windowsHide: true });
  const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: KIT, encoding: 'utf8', windowsHide: true });
  return {
    claude_version: v.status === 0 ? v.stdout.trim().split(/\r?\n/)[0].slice(0, 80) : null,
    kit_commit: kit.status === 0 ? kit.stdout.trim() : null,
    kit_dirty: dirty.status === 0 ? dirty.stdout.trim() !== '' : null,
  };
}
const AGENT_TIMEOUT_MS = 20 * 60 * 1000;
const GATE_TAIL_LINES = 40;
// Stop starting runs when a window is this full; the plan resumes later.
export const QUOTA_STOP = { five_hour: 80, seven_day: 90 };
// Windows reads TEMP and TMP, the others TMPDIR.
const TEMP_VARS = ['TEMP', 'TMP', 'TMPDIR'];
/** The agent's temp folder of a run, and the one of what runs on its change afterwards. */
export const runTemp = (folder) => path.join(folder, 'tmp');
export const afterTemp = (folder) => path.join(folder, 'tmp-after');
const FICTIONAL = { GIT_AUTHOR_NAME: 'Demo Dev', GIT_AUTHOR_EMAIL: 'dev@example.invalid', GIT_COMMITTER_NAME: 'Demo Dev', GIT_COMMITTER_EMAIL: 'dev@example.invalid' };

// Reviewer agents arrive in P8, so in E1 the person's review is the one review every
// risk level needs: the gate still follows the risk, the verifier count does not.
export const E1_MERGE_POLICY = {
  low: { gate: 'G1' },
  medium: { gate: 'G2', reviews: { any: 1 } },
  high: { gate: 'G2', reviews: { human: 1 } },
  critical: { gate: 'G2', reviews: { human: 1 } },
};

/**
 * `asdk` on the agent's PATH, for the verify skill: a shell script and a .cmd for
 * Windows, in the run's folder. They start the run's own copy of the kit
 * (kitcopy.mjs), which is made again here: the kit's own folder also holds the
 * hidden tests, and a run is not to learn where it is.
 */
export function writeShims(folder) {
  const bin = path.join(folder, 'bin');
  mkdirSync(bin, { recursive: true });
  const node = process.execPath;
  const ASDK = makeKitCopy(folder).asdk;
  writeFileSync(path.join(bin, 'asdk'), `#!/bin/sh\nexec "${node.split(path.sep).join('/')}" "${ASDK.split(path.sep).join('/')}" "$@"\n`, { mode: 0o755 });
  writeFileSync(path.join(bin, 'asdk.cmd'), `@"${node}" "${ASDK}" %*\r\n`);
  return bin;
}

/**
 * The environment of a run: the caller's, without Claude Code and kit settings that
 * would change the outcome, with the run's own metrics folder and the asdk shim.
 * With `tmp`, that folder is made and is the temp folder of everything started
 * with this environment: agents write helper files into the temp folder, and the
 * machine's own is shared by every run.
 *
 * No variable names the kit's own folder, where the hidden tests are: the shell
 * the runner was started from leaves it in PWD, npm in several of its own, and
 * both may put a folder of the kit on the PATH. Those are left out.
 */
export function runEnv(baseEnv, { metrics, bin, tmp }) {
  const env = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (/^(CLAUDE_CODE_|ANTHROPIC_|AGENTIC_)/i.test(k)) continue;
    if (k.toUpperCase() === 'PATH') env[k] = pathWithout(v, KIT);
    else if (!valueNames(v, KIT)) env[k] = v;
  }
  env.AGENTIC_METRICS_HOME = metrics;
  if (tmp) {
    mkdirSync(tmp, { recursive: true });
    for (const k of Object.keys(env)) if (TEMP_VARS.includes(k.toUpperCase())) delete env[k];
    for (const k of TEMP_VARS) env[k] = tmp;
  }
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  env[pathKey] = `${bin}${path.delimiter}${env[pathKey] ?? ''}`;
  return env;
}

/**
 * What the result events of a stream say about the session. A session has one
 * result event when it waits for its sub-agent, and one more for every time it
 * goes on after a sub-agent that ran in the background has finished. Each event
 * carries the totals of the session so far for the cost and the models, and its
 * own part for the turns, the time and the refused commands: those are added up.
 * Null when the stream has no result event.
 */
export function summarizeStream(text) {
  const events = [];
  for (const line of text.split('\n')) {
    if (!line.includes('"result"')) continue;
    try {
      const o = JSON.parse(line);
      if (o.type === 'result') events.push(o);
    } catch {
      // other output
    }
  }
  if (events.length === 0) return null;
  const last = events.at(-1);
  const added = (pick) => (events.some((o) => typeof pick(o) === 'number') ? events.reduce((n, o) => n + (typeof pick(o) === 'number' ? pick(o) : 0), 0) : undefined);
  // A refused command is counted once, by the id of its call; one without an id counts by itself.
  const refused = new Set();
  let unnamed = 0;
  for (const o of events) for (const d of Array.isArray(o.permission_denials) ? o.permission_denials : []) d?.tool_use_id ? refused.add(d.tool_use_id) : (unnamed += 1);
  const background = last.subagent_stats?.started_in_background;
  return {
    subtype: last.subtype,
    is_error: events.some((o) => o.is_error === true),
    num_turns: added((o) => o.num_turns),
    duration_ms: added((o) => o.duration_ms),
    total_cost_usd: last.total_cost_usd,
    models: [...new Set(events.flatMap((o) => Object.keys(o.modelUsage ?? {})))],
    denials: events.some((o) => Array.isArray(o.permission_denials)) ? refused.size + unnamed : null,
    events: events.length,
    background_subagents: typeof background === 'number' ? background : null,
  };
}

function countFiles(dir) {
  if (!existsSync(dir)) return 0;
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length;
}

/**
 * What a session loaded and started, read from its stream: the plug-ins it began
 * with, the kinds of sub-agents it started, the models it named for them itself
 * (none when the agent files decide), and how many files are in the memory folder
 * Claude Code keeps for the session's working directory.
 */
export function streamFacts(stream) {
  const subagents = {};
  const models = new Set();
  const seen = new Set();
  let memory = null;
  for (const line of stream.split('\n')) {
    if (!line.includes('"tool_use"') && !line.includes('"init"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.type === 'system' && o.subtype === 'init') memory = o.memory_paths?.auto ?? null;
    for (const c of Array.isArray(o.message?.content) ? o.message.content : []) {
      if (c.type !== 'tool_use' || (c.name !== 'Agent' && c.name !== 'Task') || seen.has(c.id)) continue;
      if (c.id) seen.add(c.id);
      const kind = c.input?.subagent_type ?? 'general-purpose';
      subagents[kind] = (subagents[kind] ?? 0) + 1;
      if (c.input?.model) models.add(String(c.input.model));
    }
  }
  return { plugins: loadedPlugins(stream), subagents, subagent_models: [...models].sort(), memory_files: memory === null ? null : countFiles(memory) };
}

/** Runs the agent once in the worktree; returns what the run and the quota looked like. */
function runAgent(ctx, { attempt, prompt: said }) {
  const { claude, env, wt, dir, run, profileArgs, pack } = ctx;
  const prompt = pack ? packPrompt(pack, said) : said;
  const args = [...claude.args, '-p', prompt, ...profileArgs, ...ISOLATION_ARGS, ...(pack ? packArgs(pack) : []), '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', '--allowedTools', ALLOWED_TOOLS];
  const t0 = Date.now();
  const r = spawnSync(claude.command, args, { cwd: wt, env, encoding: 'utf8', timeout: AGENT_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  const stream = r.stdout ?? '';
  writeFileSync(path.join(runDir(dir, run), `agent-${attempt}.jsonl`), stream);
  const windows = windowsFromStreamJson(stream);
  if (windows?.length) recordSnapshot(env, { windows, source: 'stream-json' });
  return {
    attempt,
    exit: r.status,
    timed_out: r.error?.code === 'ETIMEDOUT',
    wall_ms: Date.now() - t0,
    result: summarizeStream(stream),
    ...streamFacts(stream),
    reach: reachOf(stream, { kit: KIT, dir, run, pack: pack?.dir ?? null }),
    quota: Object.fromEntries((windows ?? []).map((w) => [w.name, w.used_pct])),
  };
}

/** Why a session is not one of its arm, or null: the pack's arm without the pack, the kit's arm with a plug-in. */
function armFault(arm, pack, attempt) {
  if (arm === null) return null;
  if (arm === PACK_ARM) return packLoaded(pack, attempt.plugins) ? null : 'pack_not_loaded';
  return (attempt.plugins ?? []).length === 0 ? null : 'plugin_loaded';
}

function gateTail(finish) {
  const failed = finish.gate.summary.steps.find((s) => s.result === 'fail' || s.result === 'error');
  const lines = (finish.gate.outputs[failed?.name] ?? '').trimEnd().split(/\r?\n/).slice(-GATE_TAIL_LINES);
  return `${failed ? `step "${failed.name}" ${failed.result}` : 'the gate failed'}:\n${lines.join('\n')}`;
}

/** The files `wt finish` found outside the brief's scope, as it prints them. */
function scopeLines(finish) {
  return finish.scope.outside.map((f) => `  ${f.path}  ${f.reason === 'forbidden' ? `forbidden by ${f.glob}` : 'not in the allowed paths'}`).join('\n');
}

const refused = (finish) => finish.reason === 'gate' || finish.reason === 'error' || finish.reason === 'scope';

/**
 * Executes one planned run up to the point where a person has to review it.
 * `pack` is the plan's skill pack; only a run of the pack's arm is started with it.
 * @returns {object} the last log record of the run
 */
export function executeRun(dir, planned, { baseEnv = process.env, claude, now = () => new Date(), pack = null }) {
  const { run, profile } = planned;
  const arm = planned.arm ?? null;
  if (arm === PACK_ARM && !pack) throw new Error(`${run} is a run of the pack's arm and the plan has no pack`);
  // The pack's own settings in the person's Claude Code folder, or elsewhere in their home
  // folder, would change what it does, in a way no run records: no run of either arm is
  // started while one of those files exists.
  const present = pack ? configFilesPresent(pack, baseEnv) : [];
  if (present.length) throw new Error(`${present.join(', ')} exists: it changes what the pack ${pack.name} does. No run is started while it is there.`);
  const task = loadTask(planned.task);
  const folder = runDir(dir, run);
  const metrics = path.join(folder, 'metrics');
  mkdirSync(folder, { recursive: true });
  const env = runEnv(baseEnv, { metrics, bin: writeShims(folder), tmp: runTemp(folder) });
  const log = (record) => {
    const full = { run, ...record };
    logRun(dir, full, now());
    return full;
  };
  log({ stage: 'started', task: task.id, profile, ...(arm ? { arm } : {}), ...(arm === PACK_ARM ? { pack: publicPack(pack) } : {}), repeat: planned.repeat, pilot: planned.pilot, ...versions(claude, env) });

  // A fresh demo, with worktrees inside the run folder rather than ~/wt.
  const repo = path.join(folder, 'demo-api');
  setupDemo(env, { target: repo, asdk: kitCopyAsdk(folder) });
  const config = loadConfig(env);
  config.worktrees = { root: path.join(folder, 'wt') };
  saveConfig(env, config);
  prepareBase(env, { task, repo });

  // The plan the profile belongs to, the profile's model and effort in the agent files,
  // and the experiment's merge policy, committed as the setup of this run.
  changePlan(env, { plan: PLAN_OF[profile] });
  const profiles = loadProfiles(repo);
  const chosen = profiles.profiles[profile];
  applyToAgents(repo, (role) => (Object.hasOwn(chosen.roles, role) ? resolveRole(chosen, role, task.brief.risk) : null));
  const gatesFile = path.join(repo, '.asdk', 'gates.json');
  const gates = JSON.parse(readFileSync(gatesFile, 'utf8'));
  gates.merge_policy = E1_MERGE_POLICY;
  writeFileSync(gatesFile, `${JSON.stringify(gates, null, 2)}\n`);
  git(['commit', '-q', '-am', `chore: E1 setup (${profile} profile, merge policy)`], { cwd: repo, env: { ...env, ...FICTIONAL } });

  startTask(env, {
    taskId: task.id,
    cwd: repo,
    type: task.brief.type,
    risk: task.brief.risk,
    title: task.brief.title,
    estimateHours: task.brief.estimate_hours,
    profile,
    profileSource: 'manual',
  });
  const wt = newWorktree(env, { taskId: task.id, slug: task.brief.title }).path;
  const ctx = { claude, env, wt, dir, run, profileArgs: claudeArgs(resolveRole(chosen, 'planner', task.brief.risk)), pack: arm === PACK_ARM ? pack : null };

  const attempts = [];
  // A session that did not start as its arm says, or that reached what a run is not to see.
  const notOfItsArm = () => {
    const fault = armFault(arm, pack, attempts.at(-1)) ?? reachFault(attempts.at(-1).reach);
    return fault ? log({ stage: 'failed', reason: fault, attempts, quota: attempts.at(-1).quota }) : null;
  };
  attempts.push(runAgent(ctx, { attempt: 1, prompt: `Use the implementer sub-agent to implement briefs/${task.id}.json. Wait until it has finished, then reply with its agent report.` }));
  const stopped = notOfItsArm();
  if (stopped) return stopped;
  const tryFinish = () => {
    try {
      return finishWorktree(env, { taskId: task.id });
    } catch (err) {
      return { merged: false, reason: 'error', error: err.message };
    }
  };
  const first = tryFinish();
  let finish = first;
  if (first.reason === 'scope') {
    attempts.push(
      runAgent(ctx, {
        attempt: 2,
        prompt: `wt finish did not merge your work on briefs/${task.id}.json: the change has files outside the scope of the brief. Use the implementer sub-agent again to take them out of the change, so that they are as they are on dev, commit, and reply with its agent report.\n\n${scopeLines(first)}`,
      }),
    );
    finish = tryFinish();
  } else if (refused(first)) {
    const why = first.reason === 'gate' ? gateTail(first) : first.error;
    attempts.push(
      runAgent(ctx, {
        attempt: 2,
        prompt: `wt finish did not merge your work on briefs/${task.id}.json. Use the implementer sub-agent again to fix it, commit, and reply with its agent report.\n\n${why}`,
      }),
    );
    finish = tryFinish();
  }
  if (attempts.length > 1) {
    const stoppedLater = notOfItsArm();
    if (stoppedLater) return stoppedLater;
  }

  const quota = attempts.at(-1).quota;
  const gateFailed = (f) => f.reason === 'gate' || f.reason === 'error';
  const base = {
    attempts,
    first_gate: gateFailed(first) ? 'fail' : 'pass',
    // Whether the first change stayed inside the brief's scope; null when wt finish could not say (it threw).
    first_scope: first.reason === 'scope' ? 'fail' : first.scope ? 'pass' : null,
    outside_scope: finish.scope ? finish.scope.outside.length : null,
    risk: finish.risk ?? null,
    head_sha: finish.head_sha ?? null,
    quota,
  };
  if (refused(finish)) {
    const scope = finish.reason === 'scope';
    escalateTask(env, { taskId: task.id, kind: 'repeated_failure', reason: scope ? 'the change was still outside the scope of its brief after one retry' : 'wt finish refused the change again after one retry' });
    return log({ stage: 'review', ...base, merged: false, gate_failed: !scope, scope_blocked: scope, note: finish.error });
  }
  return log({ stage: 'review', ...base, merged: finish.merged === true, merge_sha: finish.merge_sha ?? null, gate_failed: false, scope_blocked: false });
}

/** Whether quota allows another run, from the latest window percentages seen. */
export function quotaAllows(quota = {}) {
  const over = Object.entries(QUOTA_STOP).filter(([w, limit]) => (quota[w] ?? 0) >= limit);
  return { ok: over.length === 0, over: over.map(([w]) => `${w} ${quota[w]}% (stop at ${QUOTA_STOP[w]}%)`) };
}

export const readStream = (dir, run, attempt) => readFileSync(path.join(runDir(dir, run), `agent-${attempt}.jsonl`), 'utf8');
