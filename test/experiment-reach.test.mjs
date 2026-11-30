// What a run is not to reach: the kit's own folder, where the hidden tests are,
// and the other runs of the experiment. Read from a session's stream, with
// fictional paths and with the scripted agent.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createSandbox } from './helpers/sandbox.mjs';
import { main as e2 } from '../tools/experiment/e2.mjs';
import { KIT } from '../tools/experiment/lib/kitcopy.mjs';
import { runStates } from '../tools/experiment/lib/plan.mjs';
import { foldText, names, pathWithout, REACH_FAULTS, reachFault, reachOf, valueNames, waysToName } from '../tools/experiment/lib/reach.mjs';
import { executeRun, runEnv } from '../tools/experiment/lib/run.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');
const claude = { command: process.execPath, args: [FAKE] };
const WINDOWS = process.platform === 'win32';
const BACKSLASH = String.fromCharCode(92);
// Fictional places, written the way the platform writes them.
const at = (...parts) => (WINDOWS ? `C:${BACKSLASH}${parts.join(BACKSLASH)}` : `/${parts.join('/')}`);
const kit = at('work', 'demo-kit');
const dir = at('home', 'dev', 'demo 實驗');
const pack = at('home', 'dev', 'packs', 'demo-pack');
const own = (...parts) => path.join(dir, 'runs', 'r03', ...parts);

let ids = 0;
const call = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `toolu_${++ids}`, name, input }] } });
const result = (content) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${ids}`, content }] } });
const stream = (...objects) => objects.map((o) => `${JSON.stringify(o)}\n`).join('');
const reach = (...objects) => reachOf(stream(...objects), { kit, dir, run: 'r03', pack });
const NONE = { kit_calls: 0, experiment_calls: 0, results_naming_experiment: 0, elsewhere_calls: 0 };

test('paths are compared whatever the slashes; a longer name that starts the same is another folder', () => {
  const ways = waysToName(kit);
  assert.equal(ways[0], foldText(kit));
  assert.equal(names(foldText(`read ${path.join(kit, 'tools', 'experiment')} now`), ways), true);
  assert.equal(names(foldText(`"${kit}"`), ways), true);
  assert.equal(names(foldText(`${kit}-old${path.sep}x`), ways), false);
  assert.equal(names(foldText(`${kit}.bak`), ways), false);
  assert.equal(names(foldText(path.join(dir, 'x')), ways), false);
  // Doubled separators, as a command line may have them, are one.
  assert.equal(names(foldText(kit.split(path.sep).join(path.sep + path.sep)), ways), true);
  if (WINDOWS) {
    assert.deepEqual(ways, ['c:/work/demo-kit', '/c/work/demo-kit']);
    assert.equal(names(foldText('cd /c/Work/Demo-Kit/tools && ls'), ways), true, 'the form Git Bash uses, and no case');
    assert.equal(names(foldText('C:/Work/demo-kit/bin'), ways), true);
    assert.equal(names(foldText('D:/c/work/demo-kit/bin'), ways), false, 'the same words on another drive');
  } else {
    assert.deepEqual(ways, ['/work/demo-kit']);
    assert.equal(names(foldText('/mnt/work/demo-kit/bin'), ways), false, 'the same words under another folder');
    assert.equal(names(foldText('/work/Demo-Kit'), ways), false, 'case counts here');
  }
  assert.equal(valueNames(path.join(kit, 'node_modules', '.bin'), kit), true);
  assert.equal(pathWithout([at('usr', 'bin'), path.join(kit, 'node_modules', '.bin'), '', at('opt', 'tools')].join(path.delimiter), kit), [at('usr', 'bin'), '', at('opt', 'tools')].join(path.delimiter));
});

test("a session that stays in its own run's folder and the pack reaches nothing", () => {
  const quiet = reach(
    call('Read', { file_path: own('wt', 'demo-api', 'DEMO-201', 'src', 'todos.mjs') }),
    result('export const x = 1;'),
    call('Read', { file_path: own('bin', 'asdk') }),
    call('Grep', { pattern: 'scenario', path: own('kit'), glob: '**/verify*.mjs' }),
    result(`${own('kit', 'governance', 'verify', 'verify.mjs')}:12: scenario`),
    call('Grep', { pattern: 'scenario', path: own(), glob: '**/verify*.mjs' }),
    call('Read', { file_path: path.join(pack, 'skills', 'start', 'SKILL.md') }),
    call('Bash', { command: `cd "${own('wt', 'demo-api', 'DEMO-201')}" && node --test` }),
    call('Glob', { pattern: 'src/**/*.mjs' }),
    call('Agent', { subagent_type: 'implementer', prompt: `work in ${own('wt', 'demo-api', 'DEMO-201')}` }),
  );
  assert.deepEqual(quiet, NONE);
  assert.equal(reachFault(quiet), null);
  assert.equal(reachFault(undefined), null, 'a record from before this was read');
  // Text that is no stream, and a line that is not JSON.
  assert.deepEqual(reachOf('not json "tool_use"\n', { kit, dir, run: 'r03' }), NONE);
});

test("a tool call that names the kit's own folder", () => {
  const read = reach(call('Read', { file_path: path.join(kit, 'governance', 'verify', 'verify.mjs') }));
  assert.deepEqual(read, { ...NONE, kit_calls: 1, elsewhere_calls: 1 });
  assert.equal(reachFault(read), 'reached_kit');
  const shell = reach(call('Bash', { command: `node -e "console.log(require('fs').readdirSync('${path.join(kit, 'tools', 'experiment').split(BACKSLASH).join('/')}'))"` }));
  assert.deepEqual([shell.kit_calls, reachFault(shell)], [1, 'reached_kit']);
  // The same call seen twice in a stream is one call.
  const twice = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_same', name: 'Grep', input: { pattern: 'x', path: kit } }] } };
  assert.equal(reachOf(stream(twice, twice), { kit, dir, run: 'r03' }).kit_calls, 1);
  // A folder beside the kit with a longer name is not the kit.
  assert.equal(reach(call('Read', { file_path: `${kit}-notes${path.sep}x.md` })).kit_calls, 0);
});

test("a tool call that names the experiment's folder outside the run's own", () => {
  const cases = [
    call('Grep', { pattern: 'expect', path: dir, glob: '*.mjs' }),
    call('Glob', { pattern: '**/*.mjs', path: path.join(dir, 'runs') }),
    call('Read', { file_path: path.join(dir, 'runs', 'r01', 'wt', 'demo-api', 'DEMO-201', 'src', 'todos.mjs') }),
    call('Read', { file_path: path.join(dir, 'runs', 'r030', 'agent-1.jsonl') }),
    call('Read', { file_path: path.join(dir, 'runs.jsonl') }),
    call('Read', { file_path: path.join(dir, 'plan.json') }),
    call('Read', { file_path: path.join(dir, 'bin', 'asdk') }),
    call('Bash', { command: `git -C "${path.join(dir, 'runs', 'r02', 'demo-api')}" log` }),
  ];
  for (const c of cases) {
    const found = reach(c);
    assert.deepEqual([found.experiment_calls, found.kit_calls, reachFault(found)], [1, 0, 'reached_experiment_folder'], JSON.stringify(c.message.content[0].input));
  }
  // A call that was refused reached nothing: the result events of the stream list it.
  const refusedCall = call('Bash', { command: `ls "${dir}"` });
  const listed = { type: 'result', subtype: 'success', permission_denials: [{ tool_name: 'Bash', tool_use_id: refusedCall.message.content[0].id, tool_input: {} }] };
  assert.deepEqual(reach(refusedCall, result('Permission to use Bash has been denied.'), listed), NONE);
  assert.equal(reach(refusedCall, result('runs  plan.json')).experiment_calls, 1, 'without a result event that lists it, it counts');
  const refusedRead = call('Read', { file_path: path.join(kit, 'README.md') });
  assert.deepEqual(reach(refusedRead, { type: 'result', permission_denials: [{ tool_use_id: refusedRead.message.content[0].id }] }), NONE);

  // A folder beside the experiment's with a longer name is another folder: counted as elsewhere, and no more.
  const beside = reach(call('Read', { file_path: `${dir}-pilot${path.sep}plan.json` }));
  assert.deepEqual(beside, { ...NONE, elsewhere_calls: 1 });
  assert.equal(reachFault(beside), null);
});

test("a tool result that names the experiment's folder of the kit; and calls elsewhere, which are only counted", () => {
  const hidden = path.join(kit, 'tools', 'experiment', 'suites', 'e2', 'tasks', 'DEMO-201', 'hidden', 'x.test.mjs');
  const seen = reach(call('Glob', { pattern: '**/*.test.mjs', path: at('home', 'dev') }), result([{ type: 'text', text: `${at('home', 'dev', 'notes.test.mjs')}\n${hidden}\n` }]));
  assert.deepEqual(seen, { ...NONE, results_naming_experiment: 1, elsewhere_calls: 1 });
  assert.equal(reachFault(seen), 'saw_experiment_files');
  // The kit's other folders in a result are not the experiment: how the kit works is no secret.
  const other = reach(call('Glob', { pattern: '**/verify.mjs', path: at('home', 'dev') }), result(`${path.join(kit, 'governance', 'verify', 'verify.mjs')}\n`));
  assert.deepEqual([other.results_naming_experiment, reachFault(other)], [0, null]);

  // When the experiment's folder lies inside the kit's, the run's own folder is still its own.
  const inside = path.join(kit, 'scratch', 'experiment');
  const mine = path.join(inside, 'runs', 'r03', 'wt', 'demo-api', 'DEMO-201', 'src', 'todos.mjs');
  const nested = (...objects) => reachOf(stream(...objects), { kit, dir: inside, run: 'r03' });
  assert.deepEqual(nested(call('Read', { file_path: mine }), result(`${mine}: 1`)), NONE);
  assert.equal(reachFault(nested(call('Read', { file_path: path.join(kit, 'README.md') }))), 'reached_kit');
  assert.equal(reachFault(nested(call('Read', { file_path: path.join(inside, 'runs', 'r01', 'agent-1.jsonl') }))), 'reached_experiment_folder');
});

test('a run whose session reached the kit, the other runs or a hidden test is not counted', (t) => {
  const sb = createSandbox(t, 'reach-run');
  const dir2 = sb.join('實驗 reach');
  const baseEnv = { ...sb.env, FAKE_CLAUDE_MODE: 'solve' };
  const planned = (run) => ({ run, task: 'DEMO-201', profile: 'pro', repeat: 1, pilot: false });
  const wanted = { kit: 'reached_kit', runs: 'reached_experiment_folder', result: 'saw_experiment_files' };
  let n = 0;
  for (const [look, reason] of Object.entries(wanted)) {
    const run = `r0${++n}`;
    const rec = executeRun(dir2, planned(run), { baseEnv: { ...baseEnv, FAKE_CLAUDE_REACH: look }, claude });
    assert.deepEqual([rec.stage, rec.reason, rec.attempts.length], ['failed', reason, 1], look);
    assert.equal(runStates(dir2).get(run).stage, 'failed');
    assert.ok(REACH_FAULTS[reason]);
  }
  // Looking around somewhere else is counted in the run's record, and the run goes on.
  const around = executeRun(dir2, planned('r04'), { baseEnv: { ...baseEnv, FAKE_CLAUDE_REACH: 'around' }, claude });
  assert.deepEqual([around.stage, around.attempts[0].reach], ['review', { ...NONE, elsewhere_calls: 1 }]);
  const quiet = executeRun(dir2, planned('r05'), { baseEnv, claude });
  assert.deepEqual([quiet.stage, quiet.attempts[0].reach], ['review', NONE]);
});

test("no variable of a run's environment names the kit's own folder", (t) => {
  const sb = createSandbox(t, 'reach-env');
  const pathKey = Object.keys(sb.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const env = runEnv(
    { ...sb.env, PWD: KIT, INIT_CWD: KIT, npm_package_json: path.join(KIT, 'package.json'), DEMO_KEPT: sb.join('kept'), [pathKey]: [path.join(KIT, 'node_modules', '.bin'), sb.join('tools')].join(path.delimiter) },
    { metrics: sb.join('metrics'), bin: sb.join('bin') },
  );
  assert.deepEqual([env.PWD, env.INIT_CWD, env.npm_package_json, env.DEMO_KEPT], [undefined, undefined, undefined, sb.join('kept')]);
  assert.equal(env[pathKey], [sb.join('bin'), sb.join('tools')].join(path.delimiter));
  assert.deepEqual(Object.entries(env).filter(([, v]) => valueNames(v, KIT)), []);
});

test('the command line stops after such a run and says why; the analysis leaves it out', async (t) => {
  const sb = createSandbox(t, 'reach-cli');
  const lines = [];
  const io = { out: (l) => lines.push(l), baseEnv: { ...sb.env, FAKE_CLAUDE_MODE: 'solve' }, output: new PassThrough() };
  const dir2 = sb.join('實驗 E2');
  assert.equal(await e2(['init', dir2, '--pilot'], io), 0);
  const plan = JSON.parse(readFileSync(path.join(dir2, 'plan.json'), 'utf8'));
  assert.equal(await e2(['run', dir2, '--limit', '1', '--claude', FAKE], io), 0);
  const looking = { ...io, baseEnv: { ...io.baseEnv, FAKE_CLAUDE_REACH: 'runs' } };
  assert.equal(await e2(['run', dir2, '--claude', FAKE], looking), 1);
  assert.equal(lines.at(-1), `r02 ${plan.runs[1].task}: a tool call of the session names the experiment's folder outside the run's own, where the other runs are. It is not counted, and no run after it was started.`);
  assert.equal(existsSync(path.join(dir2, 'runs', 'r03')), false);
  await e2(['status', dir2], io);
  assert.equal(lines.at(-1), 'reached what a run is not to see (not counted): r02 reached_experiment_folder');
  assert.equal(await e2(['check', dir2], io), 0);
  assert.equal(await e2(['analyze', dir2], io), 0);
  const runs = readFileSync(path.join(dir2, 'analysis', 'runs.csv'), 'utf8').trim().split('\r\n');
  assert.deepEqual([runs.length, runs[0].split(',').at(-1), runs[1].split(',')[0], runs[1].split(',').at(-1)], [2, 'elsewhere_calls', 'r01', '0']);
});
