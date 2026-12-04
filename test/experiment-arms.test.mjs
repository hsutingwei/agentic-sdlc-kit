// The analysis of a plan with arms: the kit alone and with a skill pack, side by
// side, and the rule for what counts as a difference. With the scripted agent
// and a fictional pack.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makePack } from './helpers/pack.mjs';
import { createSandbox } from './helpers/sandbox.mjs';
import { ARM_COLUMNS, CELL_COLUMNS, cellRows, signNeeded, signTest, writeAnalysis } from '../tools/experiment/lib/analyze.mjs';
import { loadPack } from '../tools/experiment/lib/pack.mjs';
import { savePlan } from '../tools/experiment/lib/plan.mjs';
import { checkRun, pendingChecks } from '../tools/experiment/lib/retro.mjs';
import { executeRun } from '../tools/experiment/lib/run.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');
const claude = { command: process.execPath, args: [FAKE] };

test('the sign test: how many cells must point the same way', () => {
  // Two-sided, 5 %: 13 of 16 (p = 0.021; 12 of 16 is 0.077), 8 of 8 (0.008; 7 of 8 is 0.070), 6 of 6 (0.031).
  assert.deepEqual([16, 8, 6, 5, 1, 0].map(signNeeded), [13, 8, 6, null, null, null]);
  const cells = (pairs) => pairs.map(([kit, pack]) => ({ kit_x: kit, pack_x: pack }));
  const sixHigher = cells([[1, 2], [1, 3], [2, 5], [1, 1.5], [3, 4], [2, 2.1]]);
  assert.deepEqual(signTest(sixHigher, 'x'), { cells: 6, higher: 6, lower: 0, needed: 6, differs: 'higher' });
  assert.deepEqual(signTest([...sixHigher.slice(1), ...cells([[2, 1]])], 'x'), { cells: 6, higher: 5, lower: 1, needed: 6, differs: null });
  // Equal cells are left out, and a cell with one arm only is not compared.
  assert.deepEqual(signTest([...sixHigher.map((c) => ({ kit_x: c.pack_x, pack_x: c.kit_x })), ...cells([[1, 1], [null, 2]])], 'x'), { cells: 7, higher: 0, lower: 6, needed: 6, differs: 'lower' });
  assert.deepEqual(signTest(cells([[1, 2], [1, 2]]), 'x'), { cells: 2, higher: 2, lower: 0, needed: null, differs: null });
});

test('the arms differ on the hidden tests only where every run of one passes and no run of the other does', () => {
  const row = (arm, hidden, committed = true) => ({ task: 'DEMO-201', profile: 'pro', arm, hidden_tests: hidden, _committed: committed, list_cost_usd: 1, agent_wall_s: 10 });
  const differs = (...rows) => cellRows(rows)[0].hidden_differs;
  assert.equal(differs(row('kit', 'fail'), row('kit', 'fail'), row('pack', 'pass'), row('pack', 'pass')), 'pack');
  assert.equal(differs(row('kit', 'pass'), row('kit', 'pass'), row('pack', 'fail'), row('pack', null, false)), 'kit', 'a run that left no change does not pass');
  assert.equal(differs(row('kit', 'fail'), row('kit', 'pass'), row('pack', 'pass'), row('pack', 'pass')), '', 'one run of the other arm passes');
  assert.equal(differs(row('kit', 'fail'), row('pack', 'pass')), '', 'one run of each is not enough');
  const waiting = cellRows([row('kit', 'fail'), row('kit', 'fail'), row('pack', 'pass'), row('pack', null)])[0];
  assert.deepEqual([waiting.hidden_differs, waiting.unchecked], ['', 1], 'a change that was not checked yet is not judged');
  assert.deepEqual(cellRows([{ task: 'DEMO-101', profile: 'pro', arm: null }]), [], 'a plan without arms has no cells');
});

test('the analysis of a plan with arms: by arm, side by side, and what was not counted', (t) => {
  const sb = createSandbox(t, 'e3-analysis');
  const dir = sb.join('實驗 兩組');
  const pack = loadPack(makePack(sb, { checkout: true }).file);
  // The kit's arm leaves DEMO-201 half-done twice, the pack's arm solves it twice; DEMO-202 is solved by both.
  const planned = [
    ['r01', 'DEMO-201', 'kit', 1, 'shallow'],
    ['r02', 'DEMO-201', 'pack', 1, 'solve'],
    ['r03', 'DEMO-202', 'pack', 1, 'solve'],
    ['r04', 'DEMO-201', 'pack', 2, 'solve'],
    ['r05', 'DEMO-202', 'kit', 1, 'solve'],
    ['r06', 'DEMO-201', 'kit', 2, 'shallow'],
    ['r07', 'DEMO-202', 'pack', 2, 'unloaded'],
  ].map(([run, task, arm, repeat, mode]) => ({ run, task, profile: 'pro', arm, repeat, pilot: false, mode }));
  savePlan(dir, { suite: 'e9', seed: 5, pilot: null, arms: ['kit', 'pack'], pack, runs: planned.map(({ mode, ...r }) => r) });
  for (const { mode, ...r } of planned) {
    const baseEnv = { ...sb.env, FAKE_CLAUDE_MODE: mode === 'unloaded' ? 'solve' : mode, ...(mode === 'unloaded' ? { FAKE_CLAUDE_PLUGINS: 'none' } : {}), ...(r.run === 'r04' ? { FAKE_CLAUDE_SUBAGENT: 'demo-pack:demo-worker opus', FAKE_CLAUDE_MEMORY: '1' } : {}) };
    executeRun(dir, r, { baseEnv, claude, pack });
  }

  // Before the hidden tests have run, no cell is judged.
  const early = readFileSync(writeAnalysis(dir).files.summary, 'utf8');
  assert.match(early, /- Hidden tests: 6 change\(s\) not checked yet \(run `check`\); their cells are not judged\./);
  assert.match(early, /- Hidden tests: no difference shown\./);

  for (const s of pendingChecks(dir)) checkRun(dir, s, { baseEnv: sb.env });
  const { rows, arms, cells, files } = writeAnalysis(dir);
  assert.deepEqual(rows.map((r) => `${r.run} ${r.arm} ${r.hidden_tests}`), ['r01 kit fail', 'r02 pack pass', 'r03 pack pass', 'r04 pack pass', 'r05 kit pass', 'r06 kit fail'], 'the run that was not of its arm is not a row');

  const arm = (name, profile) => arms.find((a) => a.arm === name && a.profile === profile);
  assert.deepEqual(arms.map((a) => `${a.arm} ${a.profile}`), ['kit pro', 'kit all', 'pack pro', 'pack all']);
  assert.deepEqual([arm('kit', 'all').runs, arm('kit', 'all').hidden_checked, arm('kit', 'all').hidden_passed, arm('kit', 'all').runs_with_plugin_agents], [3, 3, 1, 0]);
  const p = arm('pack', 'pro');
  assert.deepEqual([p.runs, p.hidden_passed, p.first_gate_passed, p.timed_out, p.no_change, p.runs_naming_a_model, p.runs_with_plugin_agents, p.runs_writing_memory], [3, 3, 3, 0, 0, 1, 1, 1]);

  assert.deepEqual(cells.map((c) => [c.task, c.kit_runs, c.pack_runs, c.kit_hidden_passed, c.pack_hidden_passed, c.hidden_differs]), [
    ['DEMO-201', 2, 2, 0, 2, 'pack'],
    ['DEMO-202', 1, 1, 1, 1, ''],
  ]);

  const csv = (file) => readFileSync(file, 'utf8').trim().split('\r\n').map((l) => l.split(','));
  const [runHeader, ...runLines] = csv(files.runs);
  const of = (run, name) => runLines.find((l) => l[0] === run)[runHeader.indexOf(name)];
  assert.deepEqual([of('r01', 'arm'), of('r01', 'plugins'), of('r01', 'subagents'), of('r01', 'subagent_models'), of('r01', 'denials'), of('r01', 'timed_out')], ['kit', '', 'implementer x1', '', '1', 'false']);
  assert.deepEqual([of('r04', 'arm'), of('r04', 'plugins'), of('r04', 'subagents'), of('r04', 'subagent_models'), of('r04', 'memory_files'), of('r04', 'models')], ['pack', 'demo-pack 1.2.0', 'demo-pack:demo-worker x1', 'opus', '1', 'sonnet']);
  assert.equal(csv(files.arms)[0].join(), ARM_COLUMNS.join()); // trim() drops the BOM
  assert.equal(csv(files.cells).length, 3);
  assert.equal(csv(files.cells)[0].join(), CELL_COLUMNS.join());

  const summary = readFileSync(files.summary, 'utf8');
  assert.match(summary, /Runs finished: 6 of 7 planned/);
  assert.match(summary, new RegExp(`Pack: demo-pack 1\\.2\\.0, commit ${pack.commit.slice(0, 12)}, from https://example\\.invalid/demo/packs \\(MIT\\)\\. It was loaded for the sessions of its arm only and installed nowhere\\.`));
  assert.match(summary, /Not counted, because the session did not start as its arm says: r07 \(pack_not_loaded\)\./);
  assert.match(summary, /\| pack \| all \| 3 \| 0 \| 3 of 3 \| 3 \| 0 \| 0 \| 0 \|/);
  assert.match(summary, /\| DEMO-201 \| pro \| 0 of 2 \| 2 of 2 \|/);
  assert.match(summary, /- Hidden tests: the arms differ in 1 of 2 cell\(s\), where every run of one arm passes and no run of the other does: DEMO-201 pro \(pack passes\)\./);
  assert.match(summary, /- List cost: with the pack higher in 0 and lower in 0 of 2 cell\(s\); too few cells for any count to say so \(0 that differ\)\. No difference shown\./);
  assert.match(summary, /\| DEMO-201 \| \w+ \| – \| – \| kit: H✗, pack: H✓, pack: H✓, kit: H✗ \|/);
  // Nothing of this machine is in what may be published.
  for (const file of Object.values(files)) assert.doesNotMatch(readFileSync(file, 'utf8'), /技能包|packs[\\/]demo-pack/, file);
});
