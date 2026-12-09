// Stands in for the reviewer agent in the second example page (review-example.mjs).
// Started where `claude -p` would be, in the folder of the review packet, it answers
// with a verdict that was written here by hand: nothing in this file is a model's
// work, and the page made from it says so in the reviewer's summary.
//
// What the kit does with the verdict is not scripted. It holds the verdict against
// the brief, and it runs the test of each finding on the commit: F1 counts as proven
// because that test really fails on the change of the example.

import { readFileSync } from 'node:fs';

const LF = String.fromCharCode(10);
const args = process.argv.slice(2);
const after = (flag, otherwise) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : otherwise);
const brief = JSON.parse(readFileSync('brief.json', 'utf8'));

const reproduction = [
  "import { test } from 'node:test';",
  "import assert from 'node:assert/strict';",
  "import { createStore } from '../../src/todos.mjs';",
  '',
  "test('an item added after clearing does not take the id of one that is still there', () => {",
  '  const store = createStore();',
  "  const first = store.add({ title: 'buy milk' });",
  "  const second = store.add({ title: 'call the bank' });",
  '  store.update(first.id, { done: true });',
  '  assert.equal(store.clearDone(), 1);',
  "  const third = store.add({ title: 'water the plants' });",
  '  assert.notEqual(third.id, second.id);',
  "  assert.deepEqual(store.list().map((item) => item.title), ['call the bank', 'water the plants']);",
  '});',
  '',
].join(LF);

const notMet = { AC2: 'See F1: an item that is not done is replaced by the next item that is added.' };
const verdict = {
  schema_version: 1,
  decision: 'concerns',
  summary:
    'A reviewer written by hand for this example, not a model. Clearing works for the items that are done. It also sets the next id back, so the next item that is added takes the id of an item that is still there and replaces it.',
  criteria: brief.acceptance_criteria.map((c) => (notMet[c.id] ? { id: c.id, result: 'not_met', note: notMet[c.id] } : { id: c.id, result: 'met' })),
  findings: [
    {
      id: 'F1',
      class: 'act_on',
      title: 'After clearing, a new item takes the id of an item that is still there and replaces it',
      detail: 'clearDone sets nextId to the number of items left plus one. With items 1 (done) and 2, clearing leaves item 2 and sets nextId to 2: the next add overwrites item 2.',
      file: 'src/todos.mjs',
      line: 65,
      reproduction: { test: reproduction },
    },
    {
      id: 'F2',
      class: 'consider',
      title: 'No test was added for the new call or for clearDone',
      detail: 'The change adds a way to delete many items at once to the HTTP layer, and the tests of the project are as they were.',
      file: 'src/server.mjs',
    },
  ],
  read_first: ['src/todos.mjs'],
};

const model = `scripted-${after('--model', 'reviewer')}`;
const lines = [
  { type: 'system', subtype: 'init', tools: after('--tools', 'Read').split(','), mcp_servers: [], skills: [], plugins: [], model, claude_code_version: '0.0.0 (scripted reviewer of the example)' },
  { type: 'result', subtype: 'success', is_error: false, result: JSON.stringify(verdict), total_cost_usd: 0, num_turns: 1, duration_ms: 0, modelUsage: {} },
];
for (const line of lines) process.stdout.write(`${JSON.stringify(line)}${LF}`);
