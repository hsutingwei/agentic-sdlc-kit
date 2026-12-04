// The facts of a project in its agent rules, written from the project's settings.
//
// An agent rules file used to say by hand which branch integrates, what each gate
// runs and which paths raise the risk. The settings say the same, and the two
// drifted apart with nothing to notice it. So that part of the rules is written
// from the settings, between two markers, and `asdk doctor` holds the text
// against a fresh writing of it.
//
// The facts are in a code block: the gate that checks the paths named in agent
// instructions does not read code blocks, and a rule for a file that is not
// there yet must not fail it.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { usageError } from '../../core/errors.mjs';
import { integrationBranch, PROJECT_FILE, readProjectSettings } from '../../core/project.mjs';
import { RISKS } from '../../collector/lib/tasks.mjs';
import { loadGateConfig } from '../gate/gate.mjs';
import { loadRiskPaths, RISK_FILE } from '../gate/risk.mjs';
import { loadVerifyConfig } from '../verify/verify.mjs';

export const FACTS_START = '<!-- asdk:facts:start -->';
export const FACTS_END = '<!-- asdk:facts:end -->';
const LF = String.fromCharCode(10);
const FENCE = String.fromCharCode(96).repeat(3);
const slashed = (file) => file.split(path.sep).join('/');

const WHO = { any: 'by an agent or a person', agent: 'by an agent', human: 'by a person' };

/** What a merge rule asks for, in words. */
function reviewsInWords(reviews = {}) {
  const parts = [];
  for (const kind of ['any', 'agent', 'human']) {
    const n = reviews[kind];
    if (n === undefined || n === 0) continue;
    if (n === 'profile') parts.push(`as many reviews ${WHO[kind]} as the task's profile sets (1 without a profile)`);
    else parts.push(`${n} review${n === 1 ? '' : 's'} ${WHO[kind]}`);
  }
  return parts.join(' and ');
}

/**
 * The facts as lines of `label  value`, in an order that only the settings change.
 * @param {{ id: string, integration: string, gates?: object | null, risks?: object[] | null, scenarios?: string | null }} settings
 *   `gates` as loadGateConfig gives it, `risks` as loadRiskPaths gives them.
 * @returns {string[]}
 */
export function factsFrom({ id, integration, gates = null, risks = null, scenarios = null }) {
  const rows = [
    ['project', id],
    ['integration', `${integration} (the branch that asdk wt finish merges into)`],
  ];
  if (gates) {
    for (const [name, gate] of Object.entries(gates.gates)) rows.push([`gate ${name}`, gate.steps.map((step) => step.name).join(', ')]);
    for (const risk of RISKS) {
      const rule = gates.merge_policy?.[risk];
      if (!rule) continue;
      const reviews = reviewsInWords(rule.reviews);
      rows.push([`merge ${risk}`, `gate ${rule.gate}${reviews ? `, ${reviews}` : ''}`]);
    }
  }
  for (const rule of risks ?? []) rows.push([`risk ${rule.risk}`, `${rule.paths.join(', ')}${rule.reason ? ` (${rule.reason})` : ''}`]);
  if (scenarios) rows.push(['verify', `scenarios in ${scenarios} (asdk verify run)`]);
  const width = Math.max(...rows.map(([label]) => label.length));
  return rows.map(([label, value]) => `${label.padEnd(width)}  ${value}`);
}

/** The settings of the project in `top`, as factsFrom takes them. */
export function settingsOf(top) {
  const own = readProjectSettings(top);
  if (!own) throw usageError(`no ${slashed(PROJECT_FILE)}: the facts of a project are written from it`);
  return {
    id: own.id,
    integration: integrationBranch(top),
    gates: existsSync(path.join(top, '.asdk', 'gates.json')) ? loadGateConfig(top) : null,
    risks: existsSync(path.join(top, RISK_FILE)) ? loadRiskPaths(top) : null,
    scenarios: existsSync(path.join(top, '.asdk', 'verify.json')) ? loadVerifyConfig(top).scenarios_dir : null,
  };
}

/** The whole block, markers and all, without a line break at its end. */
export function renderFacts(settings) {
  return [
    FACTS_START,
    '## Project facts',
    '',
    'This section is written from the settings of the project (the .asdk folder) by',
    '`asdk init` and `asdk doctor --fix`. Change the settings, not this text.',
    '',
    `${FENCE}text`,
    ...factsFrom(settings),
    FENCE,
    FACTS_END,
  ].join(LF);
}

/** Where the block is in a text: `{ from, to }` over the markers, or null. Two blocks, or half of one, are an error. */
export function findFacts(text) {
  const from = text.indexOf(FACTS_START);
  const end = text.indexOf(FACTS_END);
  if (from === -1 && end === -1) return null;
  if (from === -1 || end === -1 || end < from) throw usageError('the project facts have one of their two markers, or have them in the wrong order');
  if (text.indexOf(FACTS_START, from + 1) !== -1 || text.indexOf(FACTS_END, end + 1) !== -1) throw usageError('the project facts are marked twice');
  return { from, to: end + FACTS_END.length };
}

/** `text` with its block replaced by `block`; null when the text has no block. */
export function withFacts(text, block) {
  const at = findFacts(text);
  return at ? text.slice(0, at.from) + block + text.slice(at.to) : null;
}
