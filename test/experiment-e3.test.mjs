// The E3 command line: its plan with two arms, the pilot in a folder of its own,
// and runs of both arms with the scripted agent and a fictional skill pack.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { makePack } from './helpers/pack.mjs';
import { createSandbox, runNode } from './helpers/sandbox.mjs';
import { main as e2 } from '../tools/experiment/e2.mjs';
import { main as e3 } from '../tools/experiment/e3.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, 'fixtures', 'fake-claude.mjs');
const SCRIPT = path.join(HERE, '..', 'tools', 'experiment', 'e3.mjs');
const readPlan = (dir) => JSON.parse(readFileSync(path.join(dir, 'plan.json'), 'utf8'));

test('E3 plans every task with max and pro, alone and with the pack, twice', async (t) => {
  const sb = createSandbox(t, 'e3-plan');
  const lines = [];
  const io = { out: (l) => lines.push(l), baseEnv: sb.env, output: new PassThrough() };
  const made = makePack(sb, { checkout: true });
  const dir = sb.join('實驗 E3');
  await assert.rejects(e3(['init', dir], io), /E3 needs the skill pack to compare with: init <dir> --pack <descriptor>/);
  await assert.rejects(e3(['init', dir, '--pack', sb.join('沒有.json')], io), /no pack descriptor at/);
  assert.equal(existsSync(dir), false, 'nothing is planned without a pack');

  assert.equal(await e3(['init', dir, '--pack', made.file, '--seed', '7'], io), 0);
  assert.match(lines.at(-1), /planned 64 runs in .* \(seed 7\); every task with max and pro, alone and with demo-pack 1\.2\.0, 2 times/);
  const plan = readPlan(dir);
  assert.deepEqual([plan.suite, plan.purpose, plan.pilot, plan.arms, plan.runs.length], ['e3', 'results', null, ['kit', 'pack'], 64]);
  assert.deepEqual([plan.pack.name, plan.pack.version, plan.pack.commit, plan.pack.dir], ['demo-pack', '1.2.0', made.descriptor.commit, made.dir]);
  const cells = new Map();
  for (const r of plan.runs) cells.set(`${r.task} ${r.profile} ${r.arm}`, [...(cells.get(`${r.task} ${r.profile} ${r.arm}`) ?? []), r.repeat]);
  assert.equal(cells.size, 32);
  assert.ok([...cells.values()].every((repeats) => repeats.sort().join() === '1,2'));
  assert.ok(plan.runs.every((r) => /^DEMO-20[1-8]$/.test(r.task) && ['max', 'pro'].includes(r.profile) && r.pilot === false));
  await assert.rejects(e2(['status', dir], io), /holds an e3 experiment; use e3\.mjs/);

  // A pack that is not what its descriptor says is refused before anything is planned.
  const wrong = makePack(sb, { checkout: false, descriptor: { version: '9.9.9' } });
  await assert.rejects(e3(['init', sb.join('另一個 E3'), '--pack', wrong.file], io), /its manifest has version 1\.2\.0, the descriptor 9\.9\.9/);

  // As a script: the error on one line, exit code 2.
  const r = runNode(SCRIPT, ['init', sb.join('第三個 E3')], { env: sb.env });
  assert.deepEqual([r.status, r.stderr.trim()], [2, 'e3: E3 needs the skill pack to compare with: init <dir> --pack <descriptor>']);
});

test('an E3 pilot is every task once with the pack; both arms run, are checked and are analysed', async (t) => {
  const sb = createSandbox(t, 'e3-pilot');
  const lines = [];
  const io = { out: (l) => lines.push(l), baseEnv: { ...sb.env, FAKE_CLAUDE_MODE: 'solve' }, output: new PassThrough() };
  const made = makePack(sb);
  const pilot = sb.join('實驗 E3 試跑');
  assert.equal(await e3(['init', pilot, '--pack', made.file, '--pilot'], io), 0);
  assert.match(lines.at(-1), /planned 8 runs in .*; a pilot: every task once with pro and demo-pack 1\.2\.0; its runs are not part of the results/);
  const plan = readPlan(pilot);
  assert.deepEqual([plan.purpose, plan.arms], ['pilot', ['pack']]);
  assert.deepEqual(plan.runs.map((r) => r.task).sort(), Array.from({ length: 8 }, (_, i) => `DEMO-${201 + i}`));
  assert.ok(plan.runs.every((r) => r.profile === 'pro' && r.arm === 'pack' && r.repeat === 1));

  const argsFile = sb.join('fake-args.jsonl');
  const seen = { ...io, baseEnv: { ...io.baseEnv, FAKE_CLAUDE_ARGS_FILE: argsFile } };
  assert.equal(await e3(['run', pilot, '--limit', '1', '--claude', FAKE], seen), 0);
  assert.ok(lines.some((l) => l.startsWith(`r01 ${plan.runs[0].task} (pack): gate passed, 1 attempt(s)`)), lines.join('\n'));
  const [args] = readFileSync(argsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.match(args[args.indexOf('-p') + 1], /^\/demo-pack:start Use the implementer sub-agent to implement briefs\/DEMO-20\d\.json\./);
  assert.equal(args[args.indexOf('--plugin-dir') + 1], made.dir);
  assert.equal(await e3(['check', pilot], io), 0);
  assert.match(lines.at(-1), /1 run\(s\) checked: 1 pass their hidden tests, 0 fail/);
  assert.equal(await e3(['analyze', pilot], io), 0);
  assert.match(lines.at(-1), /arms\.csv\n.*cells\.csv$/);
  const summary = readFileSync(path.join(pilot, 'analysis', 'summary.md'), 'utf8');
  assert.match(summary, /^# E3 pilot \(not part of the results\)\n\nRuns finished: 1 of 8 planned/);
  assert.match(summary, /\| pack \| pro \| 1 \| 0 \| 1 of 1 \|/);

  // The plan of the results, in another folder: the first runs of both arms.
  const dir = sb.join('實驗 E3');
  assert.equal(await e3(['init', dir, '--pack', made.file], io), 0);
  const full = readPlan(dir);
  const upTo = full.runs.findIndex((r) => r.arm !== full.runs[0].arm) + 1;
  assert.ok(upTo >= 2 && upTo <= 8, 'both arms are among the first runs');
  assert.equal(await e3(['run', dir, '--limit', String(upTo), '--claude', FAKE], io), 0);
  await e3(['status', dir], io);
  const status = lines.slice(-5);
  assert.equal(status[0], `64 planned: review ${upTo}, planned ${64 - upTo}`);
  assert.deepEqual([status[1].slice(0, 7), status[2].slice(0, 8), status[3]], ['  kit: ', '  pack: ', 'pack: demo-pack 1.2.0']);
  assert.equal(await e3(['check', dir], io), 0);
  assert.equal(await e3(['analyze', dir], io), 0);
  const csv = readFileSync(path.join(dir, 'analysis', 'runs.csv'), 'utf8').trim().split('\r\n').map((l) => l.split(','));
  const col = (name) => csv.slice(1).map((row) => row[csv[0].indexOf(name)]);
  assert.deepEqual(col('arm'), full.runs.slice(0, upTo).map((r) => r.arm));
  assert.deepEqual(col('plugins'), full.runs.slice(0, upTo).map((r) => (r.arm === 'pack' ? 'demo-pack 1.2.0' : '')));
  assert.ok(col('hidden_tests').every((h) => h === 'pass'));
});
