// An experiment's analysis: one row per finished run, joined from the experiment log and the
// kit's own report of that run, then compared by profile. A run is finished when
// its agent is; what came after (the hidden tests on its commit, the reviewer
// agent, a person's review) fills in the columns it has. The reviewer agent's
// decisions are set against the hidden tests: how many changes a person would
// still have to look at, and how many bad ones would slip through.
//
// In a plan with arms, the arms are set side by side as well: one row per arm and
// profile, and one per task and profile with both arms in it. What counts as a
// difference is fixed here, before any run, and is deliberately hard to reach:
//
//   hidden tests   the arms differ in a cell (task and profile) only when each has
//                  at least two runs there, every run of one passes and every run
//                  of the other does not
//   cost and time  by the sign test over the cells that have both arms, at 5 %,
//                  two-sided: with 16 cells, 13 must point the same way
//
// Anything short of that is reported as numbers and called no difference shown.
//
// Written to <experiment>/analysis/: runs.csv, profiles.csv and summary.md, and
// with arms also arms.csv and cells.csv. They hold numbers, ids and names only;
// reviewer notes, prompts, code and the paths of this machine stay out, so the
// files can be published.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildReport, toCsv } from '../../../collector/lib/report.mjs';
import { aggregateScore } from '../../../collector/lib/score.mjs';
import { readEvents } from '../../../collector/lib/store.mjs';
import { readUsage } from '../../../collector/lib/usage.mjs';
import { loadTask } from './catalogue.mjs';
import { publicPack } from './pack.mjs';
import { KIT_ARM, loadPlan, PACK_ARM, PROFILES, runDir, runStates } from './plan.mjs';
import { REACH_FAULTS } from './reach.mjs';

export const RUN_COLUMNS = [
  'run', 'task', 'type', 'risk_declared', 'risk_effective', 'profile', 'arm', 'repeat', 'pilot',
  'first_gate', 'first_scope', 'outside_scope', 'attempts', 'timed_out', 'escalations', 'decision', 'review_minutes', 'review_time_excluded', 'merged', 'escaped_defects',
  'hidden_tests', 'reviewer_status', 'reviewer_decision', 'reviewer_act_on', 'reviewer_proven', 'reviewer_outside_scope',
  'reviewer_model', 'reviewer_effort', 'reviewer_wall_s', 'reviewer_cost_usd',
  'estimate_h', 'human_h', 'efficiency', 'data_quality', 'ai_h', 'agent_wall_s', 'list_cost_usd',
  'input_tokens', 'output_tokens', 'cache_write_tokens', 'cache_read_tokens', 'five_hour_pct_after', 'seven_day_pct_after',
  'models', 'plugins', 'subagents', 'subagent_models', 'denials', 'result_events', 'background_subagents', 'memory_files', 'elsewhere_calls',
];
export const ARM_COLUMNS = [
  'arm', 'profile', 'runs', 'no_change', 'hidden_checked', 'hidden_passed', 'first_gate_passed', 'retries', 'timed_out', 'outside_scope_runs',
  'reviewer_reviewed', 'reviewer_accepted', 'reviewer_act_on', 'reviewer_proven',
  'agent_wall_s_median', 'list_cost_usd_median', 'list_cost_usd_total', 'runs_naming_a_model', 'runs_with_plugin_agents', 'runs_writing_memory', 'runs_calling_elsewhere',
];
export const CELL_COLUMNS = [
  'task', 'profile', 'kit_runs', 'pack_runs', 'kit_hidden_passed', 'pack_hidden_passed', 'unchecked', 'hidden_differs',
  'kit_list_cost_usd_median', 'pack_list_cost_usd_median', 'kit_agent_wall_s_median', 'pack_agent_wall_s_median',
];
export const PROFILE_COLUMNS = [
  'profile', 'runs', 'accepted', 'first_pass_rate', 'retries', 'escalations', 'escaped_defects',
  'reviews_timed', 'review_minutes_median', 'review_minutes_total', 'output_tokens_median', 'list_cost_usd_median', 'list_cost_usd_total',
  'ai_h_median', 'efficiency',
  'hidden_checked', 'hidden_passed', 'reviewer_reviewed', 'reviewer_accepted', 'reviewer_cost_usd_total',
];

const round = (n, d = 2) => (n === null || n === undefined || Number.isNaN(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
export function median(values) {
  const v = values.filter((x) => typeof x === 'number').sort((a, b) => a - b);
  if (v.length === 0) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}
const sum = (values) => values.reduce((n, x) => n + (typeof x === 'number' ? x : 0), 0);

/** The kit's report row of the run's task, from the run's own metrics folder. */
function kitRow(dir, state, now) {
  const env = { AGENTIC_METRICS_HOME: path.join(runDir(dir, state.run), 'metrics') };
  const { events } = readEvents(env);
  const report = buildReport({ events, usageOf: (id) => readUsage(env, id), config: {}, now });
  return report.rows.find((r) => r.task_id === state.task) ?? null;
}

/** One row per finished run. */
export function runRows(dir, { now = new Date() } = {}) {
  const plan = loadPlan(dir);
  const states = runStates(dir);
  const rows = [];
  for (const planned of plan.runs) {
    const s = states.get(planned.run);
    if (s?.stage !== 'done' && s?.stage !== 'review') continue;
    const task = loadTask(planned.task);
    // A person's numbers exist once a person has reviewed the run. A review time left out
    // (excludeReviewTime) also leaves out the kit's human hours and efficiency.
    const reviewed = s.stage === 'done';
    const excluded = Boolean(s.review_time_excluded);
    const timed = reviewed && !excluded;
    const k = kitRow(dir, s, now);
    const attempts = s.attempts ?? [];
    const hidden = s.hidden_check?.sha === s.head_sha ? s.hidden_check : null;
    const agent = s.agent_review?.sha === s.head_sha ? s.agent_review : null;
    // What the sessions of the run loaded and started (run.mjs, streamFacts); blank for runs made before it was recorded.
    const recorded = attempts.some((a) => a.subagents !== undefined);
    const union = (pick) => [...new Set(attempts.flatMap(pick))].sort();
    const kinds = {};
    for (const a of attempts) for (const [kind, n] of Object.entries(a.subagents ?? {})) kinds[kind] = (kinds[kind] ?? 0) + n;
    const counted = (pick) => (attempts.some((a) => typeof pick(a) === 'number') ? sum(attempts.map(pick)) : null);
    rows.push({
      run: planned.run,
      task: planned.task,
      type: task.brief.type,
      risk_declared: task.brief.risk,
      risk_effective: s.risk?.effective ?? null,
      profile: planned.profile,
      arm: planned.arm ?? null,
      repeat: planned.repeat,
      pilot: planned.pilot,
      timed_out: attempts.some((a) => a.timed_out),
      models: union((a) => a.result?.models ?? []).join('; ') || null,
      plugins: recorded ? union((a) => (a.plugins ?? []).map((p) => `${p.name} ${p.version ?? ''}`.trim())).join('; ') : null,
      subagents: recorded ? Object.entries(kinds).sort().map(([kind, n]) => `${kind} x${n}`).join('; ') : null,
      subagent_models: recorded ? union((a) => a.subagent_models ?? []).join('; ') : null,
      denials: counted((a) => a.result?.denials),
      result_events: counted((a) => a.result?.events),
      background_subagents: counted((a) => a.result?.background_subagents),
      elsewhere_calls: counted((a) => a.reach?.elsewhere_calls),
      memory_files: attempts.some((a) => typeof a.memory_files === 'number') ? Math.max(...attempts.map((a) => a.memory_files ?? 0)) : null,
      _committed: Boolean(s.head_sha),
      _plugin_agents: Object.keys(kinds).some((kind) => kind.includes(':')),
      first_gate: s.first_gate,
      first_scope: s.first_scope ?? null,
      outside_scope: s.outside_scope ?? null,
      attempts: attempts.length,
      escalations: k?.escalations ?? (s.gate_failed ? 1 : 0),
      decision: s.decision ?? null,
      review_minutes: timed ? s.review_minutes : null,
      review_time_excluded: excluded,
      merged: s.merged,
      escaped_defects: s.escaped_defects ?? null,
      hidden_tests: hidden?.result ?? null,
      reviewer_status: agent?.status ?? null,
      reviewer_decision: agent?.decision ?? null,
      reviewer_act_on: agent?.act_on ?? null,
      reviewer_proven: agent?.proven ?? null,
      reviewer_outside_scope: agent?.outside_scope ?? null,
      reviewer_model: agent?.model ?? null,
      reviewer_effort: agent?.effort ?? null,
      reviewer_wall_s: agent ? round(agent.wall_ms / 1000, 1) : null,
      reviewer_cost_usd: agent ? round(agent.cost_usd, 4) : null,
      estimate_h: task.brief.estimate_hours,
      human_h: timed ? k?.human_h ?? null : null,
      efficiency: timed ? k?.efficiency ?? null : null,
      data_quality: excluded ? 'Excluded' : reviewed ? k?.data_quality ?? null : null,
      ai_h: k?.ai_h ?? null,
      agent_wall_s: round(sum(attempts.map((a) => a.wall_ms)) / 1000, 1),
      list_cost_usd: round(sum(attempts.map((a) => a.result?.total_cost_usd)), 4),
      // Usage is harvested when a person's review ends the task; before that the kit has no counts.
      input_tokens: reviewed ? k?.input_tokens ?? null : null,
      output_tokens: reviewed ? k?.output_tokens ?? null : null,
      cache_write_tokens: reviewed ? k?.cache_write_tokens ?? null : null,
      cache_read_tokens: reviewed ? k?.cache_read_tokens ?? null : null,
      five_hour_pct_after: s.quota?.five_hour ?? null,
      seven_day_pct_after: s.quota?.seven_day ?? null,
      _kit: timed ? k : null,
    });
  }
  return rows;
}

/**
 * The reviewer agent's decisions against the hidden tests, over the runs that have both.
 * A change goes to a person when the reviewer did not accept it or gave no usable verdict.
 */
export function reviewerAgainstHidden(rows) {
  const both = rows.filter((r) => r.hidden_tests && r.reviewer_status);
  const pass = (r) => r.hidden_tests === 'pass';
  const usable = both.filter((r) => r.reviewer_status === 'done');
  const accepted = usable.filter((r) => r.reviewer_decision === 'accept');
  const held = usable.filter((r) => r.reviewer_decision !== 'accept');
  const none = both.filter((r) => r.reviewer_status !== 'done');
  return {
    changes: both.length,
    accepted_pass: accepted.filter(pass).length,
    accepted_fail: accepted.filter((r) => !pass(r)).length,
    held_pass: held.filter(pass).length,
    held_pass_proven: held.filter((r) => pass(r) && r.reviewer_proven > 0).length,
    held_fail: held.filter((r) => !pass(r)).length,
    no_verdict_pass: none.filter(pass).length,
    no_verdict_fail: none.filter((r) => !pass(r)).length,
    for_a_person: held.length + none.length,
    settings: [...new Set(both.map((r) => `${r.reviewer_model} at ${r.reviewer_effort} effort`))],
    cost_usd_total: round(sum(both.map((r) => r.reviewer_cost_usd)), 2),
    wall_s_median: round(median(both.map((r) => r.reviewer_wall_s)), 1),
  };
}

/** One row per profile. Repeats count like any other run. */
export function profileRows(rows) {
  return PROFILES.map((profile) => {
    const own = rows.filter((r) => r.profile === profile);
    const accepted = own.filter((r) => r.decision === 'accept');
    const score = aggregateScore(own.map((r) => r._kit).filter(Boolean));
    return {
      profile,
      runs: own.length,
      accepted: accepted.length,
      first_pass_rate: own.length ? round(own.filter((r) => r.first_gate === 'pass').length / own.length) : null,
      retries: own.filter((r) => r.attempts > 1).length,
      escalations: sum(own.map((r) => r.escalations)),
      escaped_defects: sum(accepted.map((r) => r.escaped_defects)),
      reviews_timed: own.filter((r) => typeof r.review_minutes === 'number').length,
      review_minutes_median: round(median(own.map((r) => r.review_minutes))),
      review_minutes_total: round(sum(own.map((r) => r.review_minutes))),
      output_tokens_median: median(own.map((r) => r.output_tokens)),
      list_cost_usd_median: round(median(own.map((r) => r.list_cost_usd)), 4),
      list_cost_usd_total: round(sum(own.map((r) => r.list_cost_usd)), 4),
      ai_h_median: round(median(own.map((r) => r.ai_h)), 3),
      efficiency: score.efficiency,
      hidden_checked: own.filter((r) => r.hidden_tests).length,
      hidden_passed: own.filter((r) => r.hidden_tests === 'pass').length,
      reviewer_reviewed: own.filter((r) => r.reviewer_status).length,
      reviewer_accepted: own.filter((r) => r.reviewer_decision === 'accept').length,
      reviewer_cost_usd_total: round(sum(own.map((r) => r.reviewer_cost_usd)), 4),
    };
  });
}

/** One row per arm and profile of the plan, and one per arm over every profile. */
export function armRows(rows, plan) {
  const profiles = PROFILES.filter((p) => plan.runs.some((r) => r.profile === p));
  const out = [];
  for (const arm of plan.arms ?? []) {
    for (const profile of [...profiles, 'all']) {
      const own = rows.filter((r) => r.arm === arm && (profile === 'all' || r.profile === profile));
      out.push({
        arm,
        profile,
        runs: own.length,
        no_change: own.filter((r) => !r._committed).length,
        hidden_checked: own.filter((r) => r.hidden_tests).length,
        hidden_passed: own.filter((r) => r.hidden_tests === 'pass').length,
        first_gate_passed: own.filter((r) => r.first_gate === 'pass').length,
        retries: own.filter((r) => r.attempts > 1).length,
        timed_out: own.filter((r) => r.timed_out).length,
        outside_scope_runs: own.filter((r) => r.first_scope === 'fail' || r.outside_scope > 0).length,
        reviewer_reviewed: own.filter((r) => r.reviewer_status).length,
        reviewer_accepted: own.filter((r) => r.reviewer_decision === 'accept').length,
        reviewer_act_on: sum(own.map((r) => r.reviewer_act_on)),
        reviewer_proven: sum(own.map((r) => r.reviewer_proven)),
        agent_wall_s_median: round(median(own.map((r) => r.agent_wall_s)), 1),
        list_cost_usd_median: round(median(own.map((r) => r.list_cost_usd)), 4),
        list_cost_usd_total: round(sum(own.map((r) => r.list_cost_usd)), 4),
        runs_naming_a_model: own.filter((r) => r.subagent_models).length,
        runs_with_plugin_agents: own.filter((r) => r._plugin_agents).length,
        runs_writing_memory: own.filter((r) => r.memory_files > 0).length,
        runs_calling_elsewhere: own.filter((r) => r.elsewhere_calls > 0).length,
      });
    }
  }
  return out;
}

/** One row per task and profile, with both arms in it. A run without a change does not pass its hidden tests. */
export function cellRows(rows) {
  const keys = [...new Set(rows.filter((r) => r.arm).map((r) => `${r.task}|${r.profile}`))].sort();
  return keys.map((key) => {
    const [task, profile] = key.split('|');
    const side = (arm) => {
      const own = rows.filter((r) => r.task === task && r.profile === profile && r.arm === arm);
      return {
        runs: own.length,
        passed: own.filter((r) => r.hidden_tests === 'pass').length,
        unchecked: own.filter((r) => r._committed && !r.hidden_tests).length,
        cost: round(median(own.map((r) => r.list_cost_usd)), 4),
        wall: round(median(own.map((r) => r.agent_wall_s)), 1),
      };
    };
    const kit = side(KIT_ARM);
    const pack = side(PACK_ARM);
    const unchecked = kit.unchecked + pack.unchecked;
    const enough = kit.runs >= 2 && pack.runs >= 2 && unchecked === 0;
    const all = (s) => s.passed === s.runs;
    const none = (s) => s.passed === 0;
    return {
      task,
      profile,
      kit_runs: kit.runs,
      pack_runs: pack.runs,
      kit_hidden_passed: kit.passed,
      pack_hidden_passed: pack.passed,
      unchecked,
      // The arm whose every run passes while no run of the other does; blank otherwise.
      hidden_differs: enough && all(kit) && none(pack) ? KIT_ARM : enough && all(pack) && none(kit) ? PACK_ARM : '',
      kit_list_cost_usd_median: kit.cost,
      pack_list_cost_usd_median: pack.cost,
      kit_agent_wall_s_median: kit.wall,
      pack_agent_wall_s_median: pack.wall,
    };
  });
}

/** How many of `n` cells must point the same way for a two-sided sign test at 5 %; null when no count is enough. */
export function signNeeded(n) {
  const choose = (k) => {
    let c = 1;
    for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
    return c;
  };
  for (let k = Math.floor(n / 2) + 1; k <= n; k++) {
    let tail = 0;
    for (let i = k; i <= n; i++) tail += choose(i);
    if ((2 * tail) / 2 ** n <= 0.05) return k;
  }
  return null;
}

/** The sign test of one measure over the cells that have both arms; cells where the arms are equal are left out. */
export function signTest(cells, measure) {
  const both = cells.filter((c) => typeof c[`kit_${measure}`] === 'number' && typeof c[`pack_${measure}`] === 'number');
  const higher = both.filter((c) => c[`pack_${measure}`] > c[`kit_${measure}`]).length;
  const lower = both.filter((c) => c[`pack_${measure}`] < c[`kit_${measure}`]).length;
  const needed = signNeeded(higher + lower);
  return { cells: both.length, higher, lower, needed, differs: needed !== null && Math.max(higher, lower) >= needed ? (higher > lower ? 'higher' : 'lower') : null };
}

const cell = (v) => (v === null || v === undefined ? '' : String(v));

function armLines(plan, arms, cells, notCounted) {
  const lines = ['## The arms: the kit alone, and with the skill pack', ''];
  const p = plan.pack ? publicPack(plan.pack) : null;
  if (p) lines.push(`Pack: ${p.name} ${p.version}${p.commit ? `, commit ${p.commit.slice(0, 12)}` : ''}, from ${p.source} (${p.license}). It was loaded for the sessions of its arm only and installed nowhere.`, '');
  const ofArm = notCounted.filter((s) => !REACH_FAULTS[s.reason]);
  const reached = notCounted.filter((s) => REACH_FAULTS[s.reason]);
  if (ofArm.length) lines.push(`Not counted, because the session did not start as its arm says: ${ofArm.map((s) => `${s.run} (${s.reason})`).join(', ')}.`, '');
  if (reached.length) lines.push(`Not counted, because the session reached what a run is not to see: ${reached.map((s) => `${s.run} (${s.reason})`).join(', ')}.`, '');
  lines.push('| Arm | Profile | Runs | No change left | Hidden tests pass | First gate passed | Retries | Reached the time limit | Outside the scope | Reviewer accepts | Agent time s (median) | List cost USD (median) | List cost USD (total) | Runs naming a model for a sub-agent | Runs with a plug-in\'s agents | Runs with memory files | Runs with file calls elsewhere |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  const of = (part, whole) => (whole ? `${part} of ${whole}` : '');
  for (const a of arms) {
    lines.push(`| ${a.arm} | ${a.profile} | ${a.runs} | ${a.no_change} | ${of(a.hidden_passed, a.hidden_checked)} | ${a.first_gate_passed} | ${a.retries} | ${a.timed_out} | ${a.outside_scope_runs} | ${of(a.reviewer_accepted, a.reviewer_reviewed)} | ${cell(a.agent_wall_s_median)} | ${cell(a.list_cost_usd_median)} | ${cell(a.list_cost_usd_total)} | ${a.runs_naming_a_model} | ${a.runs_with_plugin_agents} | ${a.runs_writing_memory} | ${a.runs_calling_elsewhere} |`);
  }
  lines.push('', '### Side by side, by task and profile', '');
  lines.push('| Task | Profile | Hidden tests pass, kit | Hidden tests pass, pack | List cost USD (median), kit | pack | Agent time s (median), kit | pack |', '|---|---|---|---|---|---|---|---|');
  for (const c of cells) {
    lines.push(`| ${c.task} | ${c.profile} | ${c.kit_hidden_passed} of ${c.kit_runs} | ${c.pack_hidden_passed} of ${c.pack_runs} | ${cell(c.kit_list_cost_usd_median)} | ${cell(c.pack_list_cost_usd_median)} | ${cell(c.kit_agent_wall_s_median)} | ${cell(c.pack_agent_wall_s_median)} |`);
  }
  lines.push('', '### What counts as a difference (fixed before the runs)', '');
  const unchecked = sum(cells.map((c) => c.unchecked));
  const differing = cells.filter((c) => c.hidden_differs);
  if (unchecked) lines.push(`- Hidden tests: ${unchecked} change(s) not checked yet (run \`check\`); their cells are not judged.`);
  lines.push(
    differing.length
      ? `- Hidden tests: the arms differ in ${differing.length} of ${cells.length} cell(s), where every run of one arm passes and no run of the other does: ${differing.map((c) => `${c.task} ${c.profile} (${c.hidden_differs} passes)`).join(', ')}.`
      : `- Hidden tests: no difference shown. In none of the ${cells.length} cell(s) does every run of one arm pass while no run of the other does, with two runs or more of each.`,
  );
  for (const [measure, name] of [['list_cost_usd_median', 'List cost'], ['agent_wall_s_median', 'Agent time']]) {
    const t = signTest(cells, measure);
    const rule = t.needed === null ? `too few cells for any count to say so (${t.higher + t.lower} that differ)` : `${t.needed} of the ${t.higher + t.lower} that differ must point the same way (sign test, 5 %)`;
    lines.push(`- ${name}: with the pack higher in ${t.higher} and lower in ${t.lower} of ${t.cells} cell(s); ${rule}. ${t.differs ? `The pack's arm is ${t.differs}.` : 'No difference shown.'}`);
  }
  lines.push('');
  return lines;
}

export function summaryMarkdown(plan, rows, profiles, { arms = [], cells = [], notCounted = [] } = {}) {
  const n = (pick) => rows.filter(pick).length;
  const lines = [`# ${(plan.suite ?? 'e1').toUpperCase()} ${plan.purpose === 'pilot' ? 'pilot (not part of the results)' : 'results'}`, '', `Runs finished: ${rows.length} of ${plan.runs.length} planned (seed ${plan.seed}).`];
  lines.push(`Hidden tests run on ${n((r) => r.hidden_tests)}, reviewer agent on ${n((r) => r.reviewer_status)}, reviewed by a person ${n((r) => r.decision)}.`, '');

  const a = reviewerAgainstHidden(rows);
  if (a.changes) {
    lines.push('## Reviewer agent against the hidden tests', '');
    lines.push(`One reviewer run per change (${a.settings.join('; ')}), the same whatever profile made the change; ${a.changes} change(s) have both results.`, '');
    lines.push('| | Hidden tests pass | Hidden tests fail |', '|---|---|---|');
    lines.push(`| Reviewer accepts | ${a.accepted_pass} | ${a.accepted_fail} |`);
    lines.push(`| Reviewer does not accept | ${a.held_pass} | ${a.held_fail} |`);
    lines.push(`| No usable verdict | ${a.no_verdict_pass} | ${a.no_verdict_fail} |`, '');
    lines.push(`- A person would look at ${a.for_a_person} of ${a.changes} change(s): those not accepted or without a verdict.`);
    lines.push(`- Accepted although the hidden tests fail (would slip through): ${a.accepted_fail}.`);
    lines.push(`- Not accepted although the hidden tests pass: ${a.held_pass}, ${a.held_pass_proven} of them with a proven finding.`);
    lines.push(`- Reviewer list price USD ${cell(a.cost_usd_total)} in total; ${cell(a.wall_s_median)} s per review (median).`, '');
  }

  if (plan.arms) lines.push(...armLines(plan, arms, cells, notCounted));

  lines.push('## By profile', '');
  lines.push('| Profile | Runs | Hidden tests pass | Reviewer accepts | Accepted by a person | First pass | Retries | Escalations | Escaped defects | Timed reviews | Review min (median) | Review min (total) | Output tokens (median) | List cost USD (median) | Efficiency |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  const of = (part, whole) => (whole ? `${part} of ${whole}` : '');
  for (const p of profiles) {
    lines.push(`| ${p.profile} | ${p.runs} | ${of(p.hidden_passed, p.hidden_checked)} | ${of(p.reviewer_accepted, p.reviewer_reviewed)} | ${p.accepted} | ${cell(p.first_pass_rate)} | ${p.retries} | ${p.escalations} | ${p.escaped_defects} | ${p.reviews_timed} | ${cell(p.review_minutes_median)} | ${cell(p.review_minutes_total)} | ${cell(p.output_tokens_median)} | ${cell(p.list_cost_usd_median)} | ${cell(p.efficiency)} |`);
  }
  const untimed = rows.filter((r) => r.review_time_excluded).length;
  if (untimed) lines.push('', `Review time left out for ${untimed} run(s); their decisions and checks still count.`);
  lines.push('', "## By task (S✗ still outside the brief's scope after the retry; H hidden tests; R the reviewer agent's decision; a person's review as minutes with ✓ accepted, ✗ rejected, ! escaped defect)", '');
  lines.push(`| Task | Risk | ${PROFILES.join(' | ')} |`, `|---|---|${PROFILES.map(() => '---').join('|')}|`);
  const mark = (r) => {
    const parts = r.arm ? [`${r.arm}:`] : [];
    if (r.outside_scope) parts.push('S✗');
    if (r.hidden_tests) parts.push(`H${r.hidden_tests === 'pass' ? '✓' : '✗'}`);
    if (r.reviewer_status) parts.push(`R:${r.reviewer_status === 'done' ? r.reviewer_decision : 'none'}`);
    if (r.decision) parts.push(`${r.review_time_excluded ? 'untimed' : cell(r.review_minutes)} ${r.decision === 'accept' ? '✓' : '✗'}${r.escaped_defects ? '!' : ''}`);
    return parts.length > (r.arm ? 1 : 0) ? parts.join(' ') : `${r.arm ? `${r.arm}: ` : ''}·`;
  };
  for (const task of [...new Set(rows.map((r) => r.task))].sort()) {
    const mine = rows.filter((r) => r.task === task);
    const cells = PROFILES.map((p) => mine.filter((r) => r.profile === p).map(mark).join(', ') || '–');
    lines.push(`| ${task} | ${mine[0].risk_effective ?? mine[0].risk_declared} | ${cells.join(' | ')} |`);
  }
  const repeated = [...new Set(rows.filter((r) => r.repeat > 1).map((r) => `${r.task}|${r.profile}`))];
  if (repeated.length) {
    lines.push('', '## Same task, same profile, several runs', '', '| Task | Profile | Runs | Hidden tests | Reviewer agent | Review min | Output tokens | First pass |', '|---|---|---|---|---|---|---|---|');
    for (const key of repeated.sort()) {
      const [task, profile] = key.split('|');
      const rs = rows.filter((r) => r.task === task && r.profile === profile);
      lines.push(`| ${task} | ${profile} | ${rs.length} | ${rs.map((r) => cell(r.hidden_tests)).join(', ')} | ${rs.map((r) => cell(r.reviewer_status === 'done' ? r.reviewer_decision : r.reviewer_status)).join(', ')} | ${rs.map((r) => cell(r.review_minutes)).join(', ')} | ${rs.map((r) => cell(r.output_tokens)).join(', ')} | ${rs.map((r) => r.first_gate).join(', ')} |`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

export function writeAnalysis(dir, { now = new Date() } = {}) {
  const plan = loadPlan(dir);
  const rows = runRows(dir, { now });
  const profiles = profileRows(rows);
  const out = path.join(dir, 'analysis');
  mkdirSync(out, { recursive: true });
  const files = { runs: path.join(out, 'runs.csv'), profiles: path.join(out, 'profiles.csv'), summary: path.join(out, 'summary.md') };
  const arms = armRows(rows, plan);
  const cells = plan.arms ? cellRows(rows) : [];
  const notCounted = [...runStates(dir).values()].filter((s) => s.stage === 'failed').sort((a, b) => (a.run < b.run ? -1 : 1));
  if (plan.arms) {
    files.arms = path.join(out, 'arms.csv');
    files.cells = path.join(out, 'cells.csv');
    writeFileSync(files.arms, toCsv(arms, ARM_COLUMNS));
    writeFileSync(files.cells, toCsv(cells, CELL_COLUMNS));
  }
  writeFileSync(files.runs, toCsv(rows, RUN_COLUMNS));
  writeFileSync(files.profiles, toCsv(profiles, PROFILE_COLUMNS));
  writeFileSync(files.summary, summaryMarkdown(plan, rows, profiles, { arms, cells, notCounted }));
  return { rows, profiles, arms, cells, files };
}
