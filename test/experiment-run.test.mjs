// The E1 runner, with a scripted stand-in for `claude -p` (fixtures/fake-claude.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makePack } from './helpers/pack.mjs';
import { createSandbox, git } from './helpers/sandbox.mjs';
import { readEvents } from '../collector/lib/store.mjs';
import { loadTasks } from '../collector/lib/tasks.mjs';
import { KIT } from '../tools/experiment/lib/kitcopy.mjs';
import { loadPack } from '../tools/experiment/lib/pack.mjs';
import { runStates } from '../tools/experiment/lib/plan.mjs';
import { checkRun, runContext } from '../tools/experiment/lib/retro.mjs';
import { executeRun, quotaAllows, runEnv, streamFacts, summarizeStream } from '../tools/experiment/lib/run.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');
const claude = { command: process.execPath, args: [FAKE] };

function setup(t, label, mode = 'solve') {
  const sb = createSandbox(t, label);
  const dir = sb.join('實驗 E1');
  return { sb, dir, baseEnv: { ...sb.env, FAKE_CLAUDE_MODE: mode, CLAUDE_CODE_EFFORT_LEVEL: 'low' } };
}

test('a low-risk run merges after the gate; the kit records it in the run folder', (t) => {
  const { sb, dir, baseEnv } = setup(t, 'e1-run-low');
  const argsFile = sb.join('fake-args.jsonl');
  const rec = executeRun(dir, { run: 'r01', task: 'DEMO-101', profile: 'pro', repeat: 1, pilot: true }, { baseEnv: { ...baseEnv, FAKE_CLAUDE_ARGS_FILE: argsFile }, claude });
  // The person's own settings and MCP servers are kept out; what the run was made with is kept.
  const [args] = readFileSync(argsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(args.slice(args.indexOf('--setting-sources'), args.indexOf('--setting-sources') + 3), ['--setting-sources', 'project,local', '--strict-mcp-config']);
  assert.deepEqual(args.slice(args.indexOf('--model'), args.indexOf('--model') + 4), ['--model', 'sonnet', '--effort', 'high']);
  const started = runStates(dir).get('r01');
  assert.equal(started.claude_version, '0.0.0 (fake claude)');
  assert.match(started.kit_commit, /^[0-9a-f]{40}$/);
  assert.equal(typeof started.kit_dirty, 'boolean');
  assert.deepEqual([rec.stage, rec.first_gate, rec.merged, rec.risk.effective, rec.attempts.length], ['review', 'pass', true, 'low', 1]);
  assert.deepEqual([rec.first_scope, rec.outside_scope, rec.scope_blocked], ['pass', 0, false]);
  assert.deepEqual(rec.quota, { five_hour: 42, seven_day: 10 });

  const env = { ...baseEnv, AGENTIC_METRICS_HOME: path.join(dir, 'runs', 'r01', 'metrics') };
  const task = loadTasks(env).get('DEMO-101');
  assert.deepEqual([task.profile, task.estimate_hours, task.verifications[0].gate], ['pro', 1.5, 'G1']);
  const events = readEvents(env).events;
  assert.ok(events.some((e) => e.event === 'quota.snapshot' && e.data.source === 'stream-json'));
  assert.ok(events.some((e) => e.event === 'quota.plan-change' && e.data.plan === 'pro'));

  // The agent got the profile: planner flags on the session, model and effort in the agent file.
  const stream = readFileSync(path.join(dir, 'runs', 'r01', 'agent-1.jsonl'), 'utf8');
  assert.match(stream, /"model":"sonnet"/);
  const repo = path.join(dir, 'runs', 'r01', 'demo-api');
  assert.match(readFileSync(path.join(repo, '.claude', 'agents', 'implementer.md'), 'utf8'), /model: sonnet\neffort: high/);
  assert.match(git({ env }, repo, 'log', '--format=%s', 'dev'), /chore: E1 setup \(pro profile, merge policy\)/);
  const folder = path.join(dir, 'runs', 'r01');
  assert.ok(existsSync(path.join(folder, 'bin', 'asdk.cmd')) && existsSync(path.join(folder, 'bin', 'asdk')));
  assert.deepEqual([existsSync(path.join(dir, 'bin')), existsSync(path.join(dir, 'kit'))], [false, false], 'nothing of a run lies beside the runs');

  // What names the kit to the agent names the run's own copy, not the kit's own folder,
  // where the hidden tests are: the command on its PATH and the hooks of the demo project.
  const slashed = (p) => p.split(path.sep).join('/');
  const named = [path.join(folder, 'bin', 'asdk'), path.join(folder, 'bin', 'asdk.cmd'), path.join(repo, '.claude', 'settings.local.json')]; // the worktrees get a copy of this file
  for (const file of named) {
    const text = slashed(readFileSync(file, 'utf8').split('\\').join('/'));
    assert.ok(text.includes(slashed(path.join(folder, 'kit', 'bin', 'asdk.mjs'))), `${file} names the copy`);
    assert.equal(text.includes(slashed(KIT)), false, `${file} does not name the kit's own folder`);
  }
});

test('a medium-risk run waits for the human review; a failed gate gets one retry', (t) => {
  const { dir, baseEnv } = setup(t, 'e1-run-retry', 'break-then-fix');
  const rec = executeRun(dir, { run: 'r02', task: 'DEMO-102', profile: 'ultra', repeat: 1, pilot: false }, { baseEnv, claude });
  assert.deepEqual([rec.first_gate, rec.attempts.length, rec.merged, rec.gate_failed, rec.risk.effective], ['fail', 2, false, false, 'medium']);
  assert.deepEqual([rec.first_scope, rec.outside_scope], ['pass', 0], 'the first change failed the gate inside its scope');
  assert.match(readFileSync(path.join(dir, 'runs', 'r02', 'agent-1.jsonl'), 'utf8'), /"model":"opus"/);
  assert.equal(runStates(dir).get('r02').stage, 'review');
});

test('two failed gates end as an escalation, still for the person to look at', (t) => {
  const { dir, baseEnv } = setup(t, 'e1-run-fail', 'break');
  const rec = executeRun(dir, { run: 'r03', task: 'DEMO-109', profile: 'max', repeat: 1, pilot: false }, { baseEnv, claude });
  assert.deepEqual([rec.stage, rec.gate_failed, rec.attempts.length, rec.merged], ['review', true, 2, false]);
  const env = { ...baseEnv, AGENTIC_METRICS_HOME: path.join(dir, 'runs', 'r03', 'metrics') };
  assert.equal(loadTasks(env).get('DEMO-109').escalations.length, 1);
});

test('a change outside the brief\'s scope gets one retry with the files named', (t) => {
  const { sb, dir, baseEnv } = setup(t, 'e1-run-scope', 'stray-then-fix');
  const argsFile = sb.join('fake-args.jsonl');
  const rec = executeRun(dir, { run: 'r04', task: 'DEMO-101', profile: 'pro', repeat: 1, pilot: false }, { baseEnv: { ...baseEnv, FAKE_CLAUDE_ARGS_FILE: argsFile }, claude });
  assert.deepEqual([rec.first_gate, rec.first_scope, rec.outside_scope, rec.attempts.length], ['pass', 'fail', 0, 2]);
  assert.deepEqual([rec.merged, rec.gate_failed, rec.scope_blocked], [true, false, false]);
  const retry = readFileSync(argsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l))[1];
  const prompt = retry[retry.indexOf('-p') + 1];
  assert.match(prompt, /^wt finish did not merge your work on briefs\/DEMO-101\.json: the change has files outside the scope/);
  assert.match(prompt, / {2}docs\/筆記 notes\.md {2}not in the allowed paths$/);
  assert.equal(existsSync(path.join(dir, 'runs', 'r04', 'demo-api', 'docs')), false, 'the stray file was not merged');
});

test('a change still outside the scope after the retry is left for a person', (t) => {
  const { dir, baseEnv } = setup(t, 'e1-run-stray', 'stray');
  const rec = executeRun(dir, { run: 'r05', task: 'DEMO-101', profile: 'pro', repeat: 1, pilot: false }, { baseEnv, claude });
  assert.deepEqual([rec.stage, rec.first_gate, rec.first_scope, rec.outside_scope, rec.attempts.length], ['review', 'pass', 'fail', 1, 2]);
  assert.deepEqual([rec.merged, rec.gate_failed, rec.scope_blocked], [false, false, true]);
  assert.match(rec.head_sha, /^[0-9a-f]{40}$/);
  const env = { ...baseEnv, AGENTIC_METRICS_HOME: path.join(dir, 'runs', 'r05', 'metrics') };
  assert.match(loadTasks(env).get('DEMO-101').escalations[0].reason, /outside the scope of its brief after one retry/);
});

test('every run has a temp folder of its own, apart from the one used after it', (t) => {
  const { sb, dir, baseEnv } = setup(t, 'e1-run-temp');
  // What the machine's temp folder would be: the runs must leave it alone.
  const shared = sb.join('共用 temp');
  const env = { ...baseEnv, TEMP: shared, TMP: shared, TMPDIR: shared };
  executeRun(dir, { run: 'r06', task: 'DEMO-101', profile: 'pro', repeat: 1, pilot: false }, { baseEnv: env, claude });
  executeRun(dir, { run: 'r07', task: 'DEMO-101', profile: 'pro', repeat: 2, pilot: false }, { baseEnv: env, claude });
  const left = (run) => readFileSync(path.join(dir, 'runs', run, 'tmp', 'demo-101', 'probe.mjs'), 'utf8').trim().split('\n');
  assert.deepEqual([left('r06').length, left('r07').length], [1, 1], 'the second run did not find the first run\'s helper file');
  assert.equal(existsSync(shared), false);

  const state = runStates(dir).get('r06');
  const after = checkRun(dir, state, { baseEnv: env });
  assert.equal(after.hidden_check.result, 'pass');
  const used = runContext(dir, state, env).env;
  assert.deepEqual([used.TEMP, used.TMP, used.TMPDIR], Array(3).fill(path.join(dir, 'runs', 'r06', 'tmp-after')));
  assert.ok(existsSync(used.TEMP));
});

test("a run of the pack's arm differs in the pack's folder and its entry command; the kit's arm gets neither", (t) => {
  const { sb, dir, baseEnv } = setup(t, 'e3-run-arms', 'stray-then-fix');
  const pack = loadPack(makePack(sb, { checkout: true }).file);
  const argsFile = sb.join('fake-args.jsonl');
  const env = { ...baseEnv, FAKE_CLAUDE_ARGS_FILE: argsFile };
  const calls = () => readFileSync(argsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const promptOf = (args) => args[args.indexOf('-p') + 1];
  const KIT = 'Use the implementer sub-agent to implement briefs/DEMO-201.json. Wait until it has finished, then reply with its agent report.';

  const withPack = executeRun(dir, { run: 'r01', task: 'DEMO-201', profile: 'pro', arm: 'pack', repeat: 1, pilot: false }, { baseEnv: env, claude, pack });
  assert.deepEqual([withPack.stage, withPack.first_gate, withPack.first_scope, withPack.attempts.length], ['review', 'pass', 'fail', 2]);
  const [first, retry] = calls();
  assert.equal(promptOf(first), `/demo-pack:start ${KIT}`);
  assert.deepEqual(first.slice(first.indexOf('--plugin-dir'), first.indexOf('--plugin-dir') + 2), ['--plugin-dir', pack.dir]);
  assert.match(promptOf(retry), /^\/demo-pack:start wt finish did not merge your work on briefs\/DEMO-201\.json: the change has files outside the scope/, 'the retry is a session of the same arm');
  assert.ok(retry.includes('--plugin-dir'));
  for (const a of withPack.attempts) {
    assert.deepEqual([a.plugins, a.subagents, a.subagent_models, a.memory_files, a.result.denials], [[{ name: 'demo-pack', version: '1.2.0' }], { implementer: 1 }, [], 0, 1]);
  }
  const started = runStates(dir).get('r01');
  assert.deepEqual([started.arm, started.pack], ['pack', { name: 'demo-pack', version: '1.2.0', source: 'https://example.invalid/demo/packs', commit: pack.commit, license: 'MIT' }]);
  assert.doesNotMatch(JSON.stringify(started), /技能包/, "the pack's folder on this machine is not in the log");

  const alone = executeRun(dir, { run: 'r02', task: 'DEMO-201', profile: 'pro', arm: 'kit', repeat: 1, pilot: false }, { baseEnv: { ...env, FAKE_CLAUDE_MODE: 'solve' }, claude, pack });
  const third = calls()[2];
  assert.deepEqual([promptOf(third), third.includes('--plugin-dir')], [KIT, false]);
  assert.deepEqual([alone.stage, alone.attempts[0].plugins, runStates(dir).get('r02').arm, 'pack' in runStates(dir).get('r02')], ['review', [], 'kit', false]);
  // The same flags otherwise, in the same order.
  const without = (args) => args.filter((a, i) => a !== '--plugin-dir' && args[i - 1] !== '--plugin-dir' && args[i - 1] !== '-p');
  assert.deepEqual(without(first), without(third));
});

test('a run that did not start as its arm says ends as failed; the pack taking over the model shows', (t) => {
  const { sb, dir, baseEnv } = setup(t, 'e3-run-faults');
  const pack = loadPack(makePack(sb).file);
  const planned = (run, arm) => ({ run, task: 'DEMO-201', profile: 'max', arm, repeat: 1, pilot: false });

  const unloaded = executeRun(dir, planned('r01', 'pack'), { baseEnv: { ...baseEnv, FAKE_CLAUDE_PLUGINS: 'none' }, claude, pack });
  assert.deepEqual([unloaded.stage, unloaded.reason, unloaded.attempts.length, unloaded.attempts[0].plugins], ['failed', 'pack_not_loaded', 1, []]);
  assert.equal(runStates(dir).get('r01').stage, 'failed');
  // The kit's arm with a plug-in of the person's own is not the kit alone.
  const own = executeRun(dir, planned('r07', 'kit'), { baseEnv: { ...baseEnv, FAKE_CLAUDE_PLUGINS: 'own' }, claude, pack });
  assert.deepEqual([own.stage, own.reason, own.attempts[0].plugins], ['failed', 'plugin_loaded', [{ name: 'someone-s-plugin', version: '0.1.0' }]]);
  // Another version than the descriptor's is not the pack of the plan.
  const other = executeRun(dir, planned('r02', 'pack'), { baseEnv, claude, pack: { ...pack, version: '1.3.0' } });
  assert.deepEqual([other.stage, other.reason], ['failed', 'pack_not_loaded']);
  assert.throws(() => executeRun(dir, planned('r03', 'pack'), { baseEnv, claude }), /r03 is a run of the pack's arm and the plan has no pack/);
  assert.equal(runStates(dir).has('r03'), false, 'nothing was started');

  // The session named a model for a sub-agent of the pack: the profile no longer decides alone.
  const taken = executeRun(dir, planned('r04', 'pack'), { baseEnv: { ...baseEnv, FAKE_CLAUDE_SUBAGENT: 'demo-pack:demo-worker opus', FAKE_CLAUDE_MEMORY: '1', FAKE_CLAUDE_BACKGROUND: '1' }, claude, pack });
  assert.deepEqual([taken.stage, taken.attempts[0].subagents, taken.attempts[0].subagent_models, taken.attempts[0].memory_files], ['review', { 'demo-pack:demo-worker': 1 }, ['opus'], 1]);
  // That session went on after a sub-agent in the background: two result events, counted together.
  assert.deepEqual([taken.attempts[0].result.events, taken.attempts[0].result.denials, taken.attempts[0].result.num_turns, taken.attempts[0].result.background_subagents], [2, 2, 3, 1]);

  // The pack's own settings file in the person's Claude Code folder: no run of either arm starts.
  const file = path.join(sb.home, '.claude', 'rules', 'demo-pack-models.md');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, 'worker: a model');
  for (const arm of ['kit', 'pack']) {
    assert.throws(() => executeRun(dir, planned(`r0${arm === 'kit' ? 5 : 6}`, arm), { baseEnv, claude, pack }), /demo-pack-models\.md exists: it changes what the pack demo-pack does\. No run is started while it is there\./);
  }
  assert.deepEqual([runStates(dir).has('r05'), runStates(dir).has('r06'), existsSync(path.join(dir, 'runs', 'r05'))], [false, false, false]);

  // The same for the file the pack names in another tool's folder of the home folder.
  rmSync(file);
  const elsewhere = path.join(sb.home, '.demo-editor', 'rules', 'demo-pack-models.md');
  mkdirSync(path.dirname(elsewhere), { recursive: true });
  writeFileSync(elsewhere, 'worker: another model');
  for (const arm of ['kit', 'pack']) {
    assert.throws(() => executeRun(dir, planned(`r0${arm === 'kit' ? 8 : 9}`, arm), { baseEnv, claude, pack }), /\.demo-editor.rules.demo-pack-models\.md exists: it changes what the pack demo-pack does\. No run is started while it is there\./);
  }
  assert.deepEqual([runStates(dir).has('r08'), runStates(dir).has('r09')], [false, false]);
});

test('a stream with more than one result event: the parts are added up, the totals are the last', () => {
  const lines = (...objects) => objects.map((o) => `${JSON.stringify(o)}\n`).join('');
  const denied = (id) => ({ tool_name: 'Bash', tool_use_id: id, tool_input: { command: 'x' } });
  const part = (more) => ({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.34, modelUsage: { 'demo-model': {} }, ...more });
  assert.equal(summarizeStream(lines({ type: 'system', subtype: 'init' })), null);
  const one = summarizeStream(lines(part({ num_turns: 7, duration_ms: 900, permission_denials: [denied('a'), denied('b')], subagent_stats: { started_in_background: 0 } })));
  assert.deepEqual(one, { subtype: 'success', is_error: false, num_turns: 7, duration_ms: 900, total_cost_usd: 0.34, models: ['demo-model'], denials: 2, events: 1, background_subagents: 0 });
  const two = summarizeStream(
    lines(
      part({ num_turns: 5, duration_ms: 100, permission_denials: [denied('a'), denied('b'), denied('c')], subagent_stats: { started_in_background: 1 } }),
      { type: 'assistant', message: { content: [{ type: 'text', text: 'the word "result" in a line that is no result event' }] } },
      part({ num_turns: 1, duration_ms: 50, permission_denials: [denied('c'), { tool_name: 'Bash' }], modelUsage: { 'demo-model': {}, 'demo-small': {} }, subagent_stats: { started_in_background: 1 } }),
    ),
  );
  assert.deepEqual(two, { subtype: 'success', is_error: false, num_turns: 6, duration_ms: 150, total_cost_usd: 0.34, models: ['demo-model', 'demo-small'], denials: 4, events: 2, background_subagents: 1 });
  // An error in any part is an error of the session; a stream from before these fields has none of them.
  const old = summarizeStream(lines({ type: 'result', subtype: 'error_during_execution', is_error: true, total_cost_usd: 0.1 }, part({ num_turns: 1 })));
  assert.deepEqual([old.is_error, old.num_turns, old.duration_ms, old.denials, old.background_subagents], [true, 1, undefined, null, null]);
});

test('what a session started is read from its stream', () => {
  const lines = (...objects) => objects.map((o) => `${JSON.stringify(o)}\n`).join('');
  const call = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'text', text: 'x' }, { type: 'tool_use', id, name, input }] } });
  const facts = streamFacts(lines(
    { type: 'system', subtype: 'init', plugins: [{ name: 'cc-plugin-privacy', path: 'builtin' }] },
    call('t1', 'Agent', { subagent_type: 'implementer', prompt: 'a' }),
    call('t1', 'Agent', { subagent_type: 'implementer', prompt: 'a' }),
    call('t2', 'Task', { prompt: 'b', model: 'sonnet' }),
    call('t3', 'Agent', { subagent_type: 'demo-pack:demo-worker', model: 'opus' }),
    call('t4', 'Bash', { command: 'node --test' }),
    { type: 'result' },
  ));
  assert.deepEqual(facts, { plugins: [], subagents: { implementer: 1, 'general-purpose': 1, 'demo-pack:demo-worker': 1 }, subagent_models: ['opus', 'sonnet'], memory_files: null });
  assert.deepEqual(streamFacts(''), { plugins: null, subagents: {}, subagent_models: [], memory_files: null });
});

test('the run environment drops settings that would change the outcome', () => {
  const env = runEnv({ PATH: '/usr/bin', CLAUDE_CODE_EFFORT_LEVEL: 'low', ANTHROPIC_MODEL: 'x', AGENTIC_METRICS_HOME: '/real', HOME: '/home/dev' }, { metrics: '/m', bin: '/b' });
  assert.equal(env.CLAUDE_CODE_EFFORT_LEVEL, undefined);
  assert.equal(env.ANTHROPIC_MODEL, undefined);
  assert.equal(env.AGENTIC_METRICS_HOME, '/m');
  assert.equal(env.HOME, '/home/dev');
  assert.ok(env.PATH.startsWith(`/b${path.delimiter}`));
  assert.equal(env.TEMP, undefined, 'without a temp folder given, the caller\'s is kept');
  assert.deepEqual(quotaAllows({ five_hour: 79.9, seven_day: 20 }), { ok: true, over: [] });
  assert.equal(quotaAllows({ five_hour: 80 }).ok, false);
});
