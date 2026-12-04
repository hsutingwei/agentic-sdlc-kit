// The E1 command line from init to analysis, with the scripted agent and typed answers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { makePack } from './helpers/pack.mjs';
import { createSandbox } from './helpers/sandbox.mjs';
import { main } from '../tools/experiment/e1.mjs';
import { listTaskIds, loadTask } from '../tools/experiment/lib/catalogue.mjs';
import { createMain } from '../tools/experiment/lib/cli.mjs';
import { checkPack, loadPack } from '../tools/experiment/lib/pack.mjs';
import { buildPlan, savePlan } from '../tools/experiment/lib/plan.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');

test('init, pilot run, blind review, status and analysis', async (t) => {
  const sb = createSandbox(t, 'e1-cli');
  const dir = sb.join('實驗 E1');
  const lines = [];
  const out = (l) => lines.push(l);
  const baseEnv = { ...sb.env, FAKE_CLAUDE_MODE: 'solve' };
  const e1 = (args, extra = {}) => main(args, { out, baseEnv, output: new PassThrough(), ...extra });

  assert.equal(await e1(['init', dir, '--seed', '11']), 0);
  assert.match(lines.at(-1), /planned 42 runs .* the first 3 are the pilot \(DEMO-102\)/);
  await assert.rejects(e1(['init', dir]), /never replaced/);
  assert.equal(JSON.parse(readFileSync(path.join(dir, 'plan.json'), 'utf8')).suite, 'e1');

  assert.equal(await e1(['run', dir, '--pilot', '--claude', FAKE]), 0);
  assert.equal(lines.filter((l) => /^r0[123] DEMO-102: gate passed, 1 attempt\(s\)/.test(l)).length, 3);
  await e1(['status', dir]);
  assert.match(lines.at(-2), /42 planned: review 3, planned 39/);
  assert.match(lines.at(-1), /last quota seen: five_hour 42%, seven_day 10%/);

  // Start, accept, a note that must stay local; three times.
  const input = new PassThrough();
  input.end(['', 'a', 'private note 不公開', '', 'a', '', '', 'r', ''].join('\n') + '\n');
  assert.equal(await e1(['review', dir], { input }), 0);
  const shown = lines.join('\n');
  assert.match(shown, /=== Review 1 of 3 \(the profile is not shown\) ===/);
  assert.doesNotMatch(shown.split('=== Review 1')[1], /ultra|\bmax\b|\bpro\b/);
  assert.match(shown, /accepted after [\d.]+ min; hidden tests pass/);
  assert.match(shown, /rejected after [\d.]+ min/);
  assert.match(lines.at(-1), /0 review\(s\) left/);

  // A timer left running: the time is left out, the decision still counts.
  await assert.rejects(e1(['exclude-time', dir, 'r04', '--reason', 'x']), /no run r04/);
  await assert.rejects(e1(['exclude-time', dir, 'r01']), /give a reason/);
  assert.equal(await e1(['exclude-time', dir, 'r01', '--reason', 'timer ran overnight 計時沒停']), 0);

  assert.equal(await e1(['analyze', dir]), 0);
  const runsCsv = readFileSync(path.join(dir, 'analysis', 'runs.csv'), 'utf8');
  assert.equal(runsCsv.trim().split('\r\n').length, 4);
  const [header, ...data] = runsCsv.replace(/^\uFEFF/, '').trim().split('\r\n').map((l) => l.split(','));
  const col = (row, name) => row[header.indexOf(name)];
  const r01 = data.find((row) => row[0] === 'r01');
  assert.deepEqual([col(r01, 'review_minutes'), col(r01, 'review_time_excluded'), col(r01, 'human_h'), col(r01, 'data_quality')], ['', 'true', '', 'Excluded']);
  assert.ok(data.filter((row) => row[0] !== 'r01').every((row) => col(row, 'review_time_excluded') === 'false' && col(row, 'review_minutes') !== ''));
  assert.doesNotMatch(runsCsv, /overnight|計時沒停/, 'the reason is not published');
  assert.doesNotMatch(runsCsv, /private note|不公開/);
  const profiles = readFileSync(path.join(dir, 'analysis', 'profiles.csv'), 'utf8').trim().split('\r\n');
  assert.equal(profiles.length, 4);
  assert.ok(profiles[0].startsWith('profile,runs,accepted,first_pass_rate'), profiles[0]); // trim() also drops the BOM
  const summary = readFileSync(path.join(dir, 'analysis', 'summary.md'), 'utf8');
  assert.match(summary, /Runs finished: 3 of 42 planned \(seed 11\)/);
  assert.match(summary, /\| DEMO-102 \| medium \|.*untimed/);
  assert.match(summary, /Review time left out for 1 run\(s\)/);
  const timed = profiles.slice(1).map((l) => Number(l.split(',')[profiles[0].replace(/^\uFEFF/, '').split(',').indexOf('reviews_timed')]));
  assert.deepEqual(timed.sort(), [0, 1, 1], 'one pilot run per profile, one of them untimed');
});

test('an experiment folder belongs to one suite; a plan without a suite is E1', async (t) => {
  const sb = createSandbox(t, 'e1-suite');
  const lines = [];
  const io = { out: (l) => lines.push(l), baseEnv: sb.env, output: new PassThrough() };
  const other = createMain({ name: 'e9', seed: 3, plan: (seed) => ({ plan: { seed, pilot: null, runs: [] }, note: 'nothing to run' }) });

  const old = sb.join('舊 實驗');
  savePlan(old, { seed: 1, pilot: 'DEMO-101', runs: [] }); // as plans were saved before there were suites
  assert.equal(await main(['status', old], io), 0);
  await assert.rejects(other(['status', old], io), /holds an e1 experiment; use e1\.mjs/);

  const mine = sb.join('新 實驗');
  assert.equal(await other(['init', mine], io), 0);
  assert.match(lines.at(-1), /planned 0 runs in .* \(seed 3\); nothing to run/);
  await assert.rejects(main(['status', mine], io), /holds an e9 experiment; use e9\.mjs/);
  await assert.rejects(other(['run', mine, '--pilot'], io), /no pilot runs of its own/);
  await assert.rejects(other(['nope', mine], io), /usage: e9\.mjs init\|run/);

  assert.throws(() => listTaskIds('nope'), /unknown suite "nope"/);
  assert.throws(() => loadTask('DEMO-999'), /no task DEMO-999 in any suite/);
  assert.deepEqual([loadTask('DEMO-101').suite, loadTask('DEMO-101').base], ['e1', []]);
});

test('a plan with a skill pack: init reads the pack, run checks it again and stops at a run that is not of its arm', async (t) => {
  const sb = createSandbox(t, 'e3-cli-pack');
  const lines = [];
  const io = { out: (l) => lines.push(l), baseEnv: { ...sb.env, FAKE_CLAUDE_MODE: 'solve' }, output: new PassThrough() };
  const suite = createMain({
    name: 'e8',
    seed: 4,
    plan(seed, { pack: file }, { env }) {
      if (!file) throw new Error('give the pack with --pack <descriptor>');
      const pack = loadPack(file);
      checkPack(pack, env);
      return { plan: { ...buildPlan({ tasks: ['DEMO-201', 'DEMO-202'], seed, profiles: ['pro'], arms: ['kit', 'pack'] }), pack }, note: 'two arms' };
    },
  });
  const made = makePack(sb, { checkout: true });
  const dir = sb.join('實驗 兩組');
  await assert.rejects(suite(['init', dir], io), /give the pack with --pack/);
  await assert.rejects(main(['init', sb.join('另一個 E1'), '--pack', made.file], io), /e1\.mjs has no arm with a skill pack/);
  assert.equal(await suite(['init', dir, '--pack', made.file], io), 0);
  const plan = JSON.parse(readFileSync(path.join(dir, 'plan.json'), 'utf8'));
  assert.deepEqual([plan.arms, plan.pack.name, plan.pack.dir, plan.runs.length], [['kit', 'pack'], 'demo-pack', made.dir, 4]);

  assert.equal(await suite(['run', dir, '--limit', '2', '--claude', FAKE], io), 0);
  const [a, b] = plan.runs;
  assert.ok(lines.some((l) => l.startsWith(`r01 ${a.task} (${a.arm}): gate passed, 1 attempt(s)`)), lines.join('\n'));
  assert.ok(lines.some((l) => l.startsWith(`r02 ${b.task} (${b.arm}): gate passed`)));
  await suite(['status', dir], io);
  const status = lines.slice(-5).join('\n');
  assert.match(status, /4 planned: review 2, planned 2/);
  assert.match(status, / {2}kit: .*\n {2}pack: /);
  assert.match(status, new RegExp(`pack: demo-pack 1\\.2\\.0 at ${plan.pack.commit.slice(0, 12)}`));

  // The pack's folder changed after the plan was made: nothing is started.
  const skill = path.join(made.dir, 'skills', 'start', 'SKILL.md');
  const before = readFileSync(skill, 'utf8');
  writeFileSync(skill, 'changed');
  await assert.rejects(suite(['run', dir, '--claude', FAKE], io), /cannot be used: its folder has changes that are not in that commit/);
  assert.equal(existsSync(path.join(dir, 'runs', 'r03')), false);
  writeFileSync(skill, before);

  // A session that started without the pack, or the kit's arm with a plug-in: the run is not counted and the rest waits.
  const third = plan.runs[2];
  const broken = { ...io, baseEnv: { ...io.baseEnv, FAKE_CLAUDE_PLUGINS: 'none' } };
  if (third.arm === 'pack') {
    assert.equal(await suite(['run', dir, '--claude', FAKE], broken), 1);
    assert.match(lines.at(-1), new RegExp(`r03 ${third.task} \\(pack\\): not a run of its arm: the session did not start with the pack at the version of its descriptor\\. It is not counted, and no run after it was started\\.`));
    assert.equal(existsSync(path.join(dir, 'runs', 'r04')), false);
    await suite(['status', dir], io);
    assert.match(lines.at(-1), /not runs of their arm \(not counted\): r03 pack_not_loaded/);
  } else {
    // The kit's arm does not use the pack, so the same fault shows at the next run of the pack's arm.
    assert.equal(await suite(['run', dir, '--claude', FAKE], broken), 1);
    assert.match(lines.at(-1), /r04 .* \(pack\): not a run of its arm/);
  }
});
