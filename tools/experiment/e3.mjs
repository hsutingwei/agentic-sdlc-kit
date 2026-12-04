#!/usr/bin/env node
// E3: the E2 tasks with the kit alone and with an external skill pack loaded for
// the run, to see what the pack changes: the hidden tests, the cost, the time,
// and what the reviewer agent does with the changes.
//
//   node tools/experiment/e3.mjs init <dir> --pack <descriptor> [--seed <n>] [--pilot]
//   node tools/experiment/e3.mjs run <dir> [--limit <n>] [--claude <path>]
//   node tools/experiment/e3.mjs check <dir>
//   node tools/experiment/e3.mjs agent-review <dir> [--limit <n>] [--claude <path>] [--model <m>] [--effort <e>] [--no-prove]
//   node tools/experiment/e3.mjs report-check <dir>
//   node tools/experiment/e3.mjs status <dir>
//   node tools/experiment/e3.mjs analyze <dir>
//
// What each command does is described in lib/cli.mjs, and what a pack and its
// descriptor are in lib/pack.mjs. The pack is never installed and never copied
// into this repository; the kit's code names none.
//
// The plan: every E2 task with the `max` and the `pro` profile, in both arms,
// twice: 64 runs in one seeded order. The kit's arm is run again here and not
// taken from E2, so that both arms run on the same days, with the same Claude
// Code and the same tasks. `init --pilot` plans a pilot instead, in a folder of
// its own: every task once with the pack and the cheapest profile, to learn
// what a run with the pack costs and whether it reaches the time limit. A
// pilot's runs are never part of the results.

import { pathToFileURL } from 'node:url';
import { listTaskIds } from './lib/catalogue.mjs';
import { createMain, runAsScript } from './lib/cli.mjs';
import { checkPack, loadPack } from './lib/pack.mjs';
import { ARMS, buildPlan, PACK_ARM } from './lib/plan.mjs';

export const TIMES = 2;
export const E3_PROFILES = ['max', 'pro'];
export const PILOT_PROFILE = 'pro';

export const main = createMain({
  name: 'e3',
  seed: 20261129,
  plan(seed, { pilot, pack: file }, { env }) {
    if (!file) throw new Error('E3 needs the skill pack to compare with: init <dir> --pack <descriptor>');
    const pack = loadPack(file);
    checkPack(pack, env);
    const tasks = listTaskIds('e2');
    const named = `${pack.name} ${pack.version}`;
    if (pilot) {
      const plan = buildPlan({ tasks, seed, profiles: [PILOT_PROFILE], arms: [PACK_ARM] });
      return { plan: { ...plan, purpose: 'pilot', pack }, note: `a pilot: every task once with ${PILOT_PROFILE} and ${named}; its runs are not part of the results` };
    }
    const plan = buildPlan({ tasks, seed, profiles: E3_PROFILES, times: TIMES, arms: ARMS });
    return { plan: { ...plan, purpose: 'results', pack }, note: `every task with ${E3_PROFILES.join(' and ')}, alone and with ${named}, ${TIMES} times` };
  },
});

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) runAsScript(main, 'e3');
