import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSandbox } from './helpers/sandbox.mjs';
import { buildPlan, loadPlan, logRun, readLog, runStates, savePlan } from '../tools/experiment/lib/plan.mjs';

const TASKS = Array.from({ length: 12 }, (_, i) => `DEMO-${101 + i}`);
const REPEATS = ['DEMO-101', 'DEMO-108', 'DEMO-112'].map((task) => ({ task, profile: 'max', count: 2 }));

test('the plan: every task with every profile, the repeats, the pilot first, reproducible', () => {
  const plan = buildPlan({ tasks: TASKS, seed: 20261124, pilot: 'DEMO-102', repeats: REPEATS });
  assert.equal(plan.runs.length, 42);
  assert.deepEqual(new Set(plan.runs.map((r) => r.run)).size, 42);
  const pilot = plan.runs.slice(0, 3);
  assert.deepEqual(pilot.map((r) => r.task), ['DEMO-102', 'DEMO-102', 'DEMO-102']);
  assert.deepEqual(new Set(pilot.map((r) => r.profile)), new Set(['ultra', 'max', 'pro']));
  assert.ok(pilot.every((r) => r.pilot) && plan.runs.slice(3).every((r) => !r.pilot));
  for (const task of TASKS) {
    for (const profile of ['ultra', 'max', 'pro']) assert.ok(plan.runs.some((r) => r.task === task && r.profile === profile && r.repeat === 1), `${task} ${profile}`);
  }
  assert.equal(plan.runs.filter((r) => r.task === 'DEMO-108' && r.profile === 'max').length, 3);
  assert.deepEqual(buildPlan({ tasks: TASKS, seed: 20261124, pilot: 'DEMO-102', repeats: REPEATS }), plan);
  assert.notDeepEqual(buildPlan({ tasks: TASKS, seed: 7, pilot: 'DEMO-102', repeats: REPEATS }).runs, plan.runs);
  // Profiles are interleaved, not run in blocks.
  const firstTen = plan.runs.slice(3, 13).map((r) => r.profile);
  assert.ok(new Set(firstTen).size === 3, firstTen.join());
  assert.throws(() => buildPlan({ tasks: TASKS, seed: 1, pilot: 'DEMO-999' }), /not in the catalogue/);
});

test('a plan can repeat every cell, use some profiles only, and have no pilot', () => {
  const twice = buildPlan({ tasks: ['DEMO-201', 'DEMO-202'], seed: 3, times: 2, repeats: [{ task: 'DEMO-201', profile: 'pro', count: 1 }] });
  assert.equal(twice.runs.length, 13);
  assert.deepEqual([twice.pilot, twice.runs.some((r) => r.pilot)], [null, false]);
  assert.deepEqual(twice.runs.filter((r) => r.task === 'DEMO-201' && r.profile === 'pro').map((r) => r.repeat).sort(), [1, 2, 3]);
  assert.deepEqual(twice.runs.filter((r) => r.task === 'DEMO-202' && r.profile === 'ultra').map((r) => r.repeat).sort(), [1, 2]);
  const one = buildPlan({ tasks: ['DEMO-201', 'DEMO-202'], seed: 3, profiles: ['pro'] });
  assert.deepEqual(one.runs.map((r) => [r.run, r.profile, r.repeat]).sort(), [['r01', 'pro', 1], ['r02', 'pro', 1]]);
  assert.throws(() => buildPlan({ tasks: [], seed: 1 }), /no tasks to plan/);
  assert.throws(() => buildPlan({ tasks: TASKS, seed: 1, profiles: ['team'] }), /profiles must be among ultra, max, pro/);
  assert.throws(() => buildPlan({ tasks: TASKS, seed: 1, times: 0 }), /times must be a whole number/);
});

test('a plan with arms has every run once per arm, in one order; a plan without arms is unchanged', () => {
  const tasks = Array.from({ length: 8 }, (_, i) => `DEMO-${201 + i}`);
  const plan = buildPlan({ tasks, seed: 9, profiles: ['max', 'pro'], times: 2, arms: ['kit', 'pack'] });
  assert.deepEqual([plan.runs.length, plan.arms], [64, ['kit', 'pack']]);
  const cells = new Map();
  for (const r of plan.runs) cells.set(`${r.task} ${r.profile} ${r.repeat}`, [...(cells.get(`${r.task} ${r.profile} ${r.repeat}`) ?? []), r.arm]);
  assert.equal(cells.size, 32);
  assert.ok([...cells.values()].every((a) => a.sort().join() === 'kit,pack'));
  // The arms are interleaved, and neither is always first within a cell.
  assert.equal(new Set(plan.runs.slice(0, 10).map((r) => r.arm)).size, 2);
  const firstOf = new Map();
  for (const r of plan.runs) if (!firstOf.has(`${r.task} ${r.profile} ${r.repeat}`)) firstOf.set(`${r.task} ${r.profile} ${r.repeat}`, r.arm);
  assert.equal(new Set(firstOf.values()).size, 2);
  assert.deepEqual(buildPlan({ tasks, seed: 9, profiles: ['max', 'pro'], times: 2, arms: ['kit', 'pack'] }), plan);
  const one = buildPlan({ tasks, seed: 9, profiles: ['pro'], arms: ['pack'] });
  assert.ok(one.runs.length === 8 && one.runs.every((r) => r.arm === 'pack'));
  assert.throws(() => buildPlan({ tasks, seed: 1, arms: ['kit', 'other'] }), /arms must be among kit, pack, each once/);
  assert.throws(() => buildPlan({ tasks, seed: 1, arms: [] }), /arms must be among/);
  assert.throws(() => buildPlan({ tasks, seed: 1, arms: ['kit', 'kit'] }), /each once/);

  // The order of the E2 plan, as it was run before there were arms.
  const e2 = buildPlan({ tasks, seed: 20261128, times: 2 });
  assert.ok(!('arms' in e2) && e2.runs.every((r) => !('arm' in r)));
  assert.deepEqual(e2.runs[0], { run: 'r01', task: 'DEMO-205', profile: 'max', repeat: 1, pilot: false });
  assert.equal(
    e2.runs.map((r) => `${r.task.slice(-1)}${r.profile[0]}${r.repeat}`).join(' '),
    '5m1 7u2 5p1 2u2 3m1 7p1 4m1 8u1 5p2 8m1 3u2 7p2 6m1 2u1 3u1 1u2 8p2 2p2 3m2 6p1 5m2 1u1 1p2 6u2 6m2 5u1 5u2 7m2 8m2 4u1 8u2 7u1 4p2 6p2 1m1 1p1 2p1 4p1 2m2 3p2 6u1 4u2 4m2 7m1 1m2 3p1 2m1 8p1',
  );
});

test('a plan is saved once; the log is append-only and states are derived', (t) => {
  const sb = createSandbox(t, 'e1-plan');
  const dir = sb.join('實驗 E1');
  savePlan(dir, buildPlan({ tasks: TASKS, seed: 1, pilot: 'DEMO-101' }));
  assert.throws(() => savePlan(dir, buildPlan({ tasks: TASKS, seed: 2, pilot: 'DEMO-101' })), /never replaced/);
  assert.equal(loadPlan(dir).runs.length, 36);
  logRun(dir, { run: 'r01', stage: 'started', task: 'DEMO-101' });
  logRun(dir, { run: 'r01', stage: 'agent', attempts: 1 });
  logRun(dir, { run: 'r02', stage: 'started' });
  assert.equal(readLog(dir).length, 3);
  assert.deepEqual(
    (({ stage, task, attempts }) => ({ stage, task, attempts }))(runStates(dir).get('r01')),
    { stage: 'agent', task: 'DEMO-101', attempts: 1 },
  );
});
