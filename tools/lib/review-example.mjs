// The second example page: a commit a person is asked about after a reviewer agent
// did not accept it.
//
// The page of `npm run demo` is written at the moment everything a machine can check
// has passed, so its two most telling parts are empty: nothing was left unchecked and
// no reviewer had looked. This task is the other case. A scripted agent adds a call to
// the HTTP layer and to the store with no test, and hands in a report that leaves a
// file out and calls a check passed that nobody ran. The gate passes. A reviewer does
// not accept the change, with a test that fails on it.
//
// The project of this example has one risk rule more than examples/demo-api: its owner
// has made the store high risk, so the policy asks for a review by an agent and one by
// a person. The demo project itself is left as it is, because the task of
// `npm run demo` changes the store too.
//
// What is scripted: the rule, the brief, the agent's commit and report, and the
// reviewer's verdict (example-reviewer.mjs). What is not: the gate, the risk raised by
// the path, the report check, the run of the reviewer's test on the commit, and the
// page. The defect is really in the change, and the test really fails on it.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTask } from '../../collector/lib/tasks.mjs';
import { pageModel } from '../../governance/review/page.mjs';
import { runReview } from '../../governance/review/run.mjs';
import { checkTaskReport } from '../../orchestration/lib/report-check.mjs';
import { finishWorktree, newWorktree } from '../../orchestration/lib/worktree.mjs';
import { setupDemo } from './demo.mjs';
import { storyEnv } from './demo-story.mjs';

const LF = String.fromCharCode(10);
const REVIEWER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'example-reviewer.mjs');

export const EXAMPLE_TASK = 'DEMO-002';
export const EXAMPLE_RULE = { paths: ['src/todos.mjs'], risk: 'high', reason: 'the store: a wrong write loses items a client saved' };

const BRIEF = {
  schema_version: 1,
  task_id: EXAMPLE_TASK,
  project_id: 'demo-api',
  title: 'Clear the done items in one call',
  goal: 'A client can remove every todo item that is done with one request.',
  type: 'feature',
  risk: 'low',
  assignment: { role: 'implementer', model_tier: 'standard', isolation: 'fresh' },
  scope: { allowed_paths: ['src/**', 'test/**'], forbidden_paths: ['.asdk/**', '.claude/**', 'briefs/**'] },
  acceptance_criteria: [
    { id: 'AC1', text: 'DELETE /todos?done=true removes every item that is done and answers 200 with {"removed": n}.' },
    { id: 'AC2', text: 'Items that are not done are left as they are.' },
    { id: 'AC3', text: 'DELETE /todos without done=true answers 400 and removes nothing.' },
  ],
  base_branch: 'dev',
  estimate_hours: 3,
  context: { read_first: ['src/todos.mjs', 'src/server.mjs'], notes: 'Keep node:http only; no dependencies. Add tests for every acceptance criterion.' },
};

// The agent's change, as text put after a line that is in the demo project.
const CHANGE = [
  {
    file: ['src', 'todos.mjs'],
    after: ['    remove(id) {', '      return items.delete(id);', '    },'],
    add: [
      '',
      '    clearDone() {',
      '      let removed = 0;',
      '      for (const [id, todo] of items) {',
      '        if (!todo.done) continue;',
      '        items.delete(id);',
      '        removed++;',
      '      }',
      '      nextId = items.size + 1; // keep the ids small',
      '      return removed;',
      '    },',
    ],
  },
  {
    file: ['src', 'server.mjs'],
    after: ["        if (req.method === 'POST') return send(res, 201, store.add(await readJson(req)));"],
    add: [
      "        if (req.method === 'DELETE') {",
      "          if (url.searchParams.get('done') !== 'true') return send(res, 400, { error: 'only done=true can be cleared' });",
      '          return send(res, 200, { removed: store.clearDone() });',
      '        }',
    ],
  },
];

/**
 * Plays the task in a folder of its own and returns what the reviewer's page is written from.
 *
 * @param {{ root: string, baseEnv?: NodeJS.ProcessEnv }} options `root` is an empty folder the example may fill
 * @returns {{ page: object, stops: string[], review: object, report: object }} `stops` is why each
 *   `wt finish` did not merge; `review` is what the reviewer's run came to; `report` the report check
 */
export function reviewedExample({ root, baseEnv = process.env }) {
  const env = storyEnv(root, baseEnv);
  const demo = path.join(root, 'demo-api');
  setupDemo(env, { target: demo });
  const git = (cwd, ...args) => {
    const r = spawnSync('git', args, { cwd, env, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
    return r.stdout.trim();
  };

  // The owner of the project: the store is high risk. The rule is on dev, where the kit reads it.
  const rulesFile = path.join(demo, '.asdk', 'risk-paths.json');
  const rules = JSON.parse(readFileSync(rulesFile, 'utf8'));
  rules.rules.push(EXAMPLE_RULE);
  writeFileSync(rulesFile, `${JSON.stringify(rules, null, 2)}${LF}`);
  git(demo, 'add', '-A');
  git(demo, 'commit', '-q', '-m', 'chore: the store is high risk');

  // The planner: the brief is on dev before the task starts, so its scope counts.
  const briefText = `${JSON.stringify(BRIEF, null, 2)}${LF}`;
  writeFileSync(path.join(demo, 'briefs', `${EXAMPLE_TASK}.json`), briefText);
  git(demo, 'add', '-A');
  git(demo, 'commit', '-q', '-m', `docs: brief of ${EXAMPLE_TASK}`);
  // The profile says which model reviews and how many reviewers a risk gets.
  startTask(env, { taskId: EXAMPLE_TASK, cwd: demo, type: BRIEF.type, risk: BRIEF.risk, title: BRIEF.title, estimateHours: BRIEF.estimate_hours, profile: 'pro' });
  const wt = newWorktree(env, { taskId: EXAMPLE_TASK, slug: 'clear-done' }).path;

  // The agent: the feature in two files, and no test.
  for (const { file, after, add } of CHANGE) {
    const at = path.join(wt, ...file);
    const text = readFileSync(at, 'utf8');
    const anchor = after.join(LF);
    if (text.split(anchor).length !== 2) throw new Error(`the example expected one place in ${file.join('/')} to add its change to`);
    writeFileSync(at, text.replace(anchor, [...after, ...add].join(LF)));
  }
  git(wt, 'add', '-A');
  git(wt, 'commit', '-q', '-m', `feat: clear the done items in one call (${EXAMPLE_TASK})`);

  const stops = [];
  const first = finishWorktree(env, { taskId: EXAMPLE_TASK });
  if (first.merged) throw new Error('the example expected the first wt finish to ask for a review');
  stops.push(first.reviews?.blocked ? 'review_failed' : first.reason);

  // Its report leaves the store out and calls a check passed that was never run.
  const reportOf = {
    schema_version: 1,
    task_id: EXAMPLE_TASK,
    brief_sha256: createHash('sha256').update(briefText).digest('hex'),
    agent: { role: 'implementer', tool: 'claude-code' },
    status: 'completed',
    head_sha: git(wt, 'rev-parse', 'HEAD'),
    changed_files: ['src/server.mjs'],
    acceptance: [
      { id: 'AC1', status: 'met', evidence: 'DELETE /todos?done=true answers 200 with the number removed' },
      { id: 'AC2', status: 'met', evidence: 'clearDone skips the items that are not done' },
      { id: 'AC3', status: 'met', evidence: 'without done=true the call answers 400' },
    ],
    checks: [
      { check: 'unit', result: 'pass', command: 'node --test' },
      { check: 'ui', result: 'pass', command: 'asdk verify run --record' },
    ],
    summary: 'Added DELETE /todos?done=true, which removes the items that are done.',
  };
  const report = checkTaskReport(env, { taskId: EXAMPLE_TASK, text: `Done. My report:${LF}${LF}${JSON.stringify(reportOf, null, 2)}${LF}` });

  // The reviewer: a verdict written by hand, and the kit's own run of its test.
  const review = runReview(env, { taskId: EXAMPLE_TASK, claude: { command: process.execPath, args: [REVIEWER] } });

  const second = finishWorktree(env, { taskId: EXAMPLE_TASK });
  if (second.merged) throw new Error('the example expected the second wt finish to stop for the failed review');
  stops.push(second.reviews?.blocked ? 'review_failed' : second.reason);

  return { page: pageModel(env, { taskId: EXAMPLE_TASK }), stops, review, report };
}
