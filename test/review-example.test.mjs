// The second example page: a commit a reviewer did not accept. What the example shows
// is what the kit made of a scripted agent and a scripted reviewer, so it is held here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSandbox } from './helpers/sandbox.mjs';
import { renderPage } from '../governance/review/page-html.mjs';
import { DEMO_TEMPLATE } from '../tools/lib/demo.mjs';
import { EXAMPLE_RULE, EXAMPLE_TASK, reviewedExample } from '../tools/lib/review-example.mjs';

const KIT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LF = String.fromCharCode(10);
const BACKSLASH = String.fromCharCode(92);
// A drive letter with either slash, or a home folder of a POSIX machine.
const MACHINE_PATH = new RegExp(`(?<![A-Za-z])[A-Za-z]:[${BACKSLASH}${BACKSLASH}/](?!/)|/home/|/Users/`);
// The hashes, the times and the seconds of a gate step are those of one run.
const masked = (html) => html.replace(/[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z/g, '<time>').replace(/[0-9a-f]{12,}/g, '<hash>').replace(/<td>[0-9]+[.][0-9]<[/]td>/g, '<td>n</td>');

test('the example of a failed review at high risk: the gate passes, the report disagrees, the finding is proven on the commit, nothing is merged', (t) => {
  const sb = createSandbox(t, 'review-example');
  const root = sb.join('範例 資料夾');
  mkdirSync(root);
  const { page, stops, review, report } = reviewedExample({ root, baseEnv: sb.env });

  // wt finish asked for a review, and after the review it would not merge.
  assert.deepEqual(stops, ['reviews', 'review_failed']);
  assert.deepEqual(page.stops.map((stop) => stop.kind), ['review_failed']);
  assert.equal(page.gate.result, 'pass', 'the tests of the project do not see the defect');
  // The store is high risk by a rule of the example's own project: the policy asks for an agent and a person,
  // and a passing review by the person would leave the agent's review owed. The page says so.
  assert.deepEqual([page.task.id, page.risk.declared, page.risk.effective, page.rule.passes], [EXAMPLE_TASK, 'low', 'high', 0]);
  assert.deepEqual([page.rule.reviews, page.after_pass], [{ any: 0, agent: 1, human: 1 }, { agent: 1, human: 0, any: 0 }]);
  assert.ok(page.risk.matches.some((match) => match.path === 'src/todos.mjs' && match.reason === EXAMPLE_RULE.reason));
  assert.equal(readFileSync(path.join(DEMO_TEMPLATE, '.asdk', 'risk-paths.json'), 'utf8').includes('src/todos.mjs'), false, 'the demo project has no such rule: the example adds it to its own copy');

  // What was not checked, from the records: no test with the risky file, and a report that does not hold.
  assert.deepEqual(page.gaps.map((gap) => gap.kind), ['risk_without_test', 'report_disagrees', 'claims_unrecorded', 'no_verification']);
  assert.deepEqual(page.gaps[0].items, ['src/server.mjs', 'src/todos.mjs']);
  assert.match(page.gaps[1].items.join(LF), /changed_files leaves out: src\/todos[.]mjs/);
  assert.deepEqual(page.gaps[2].items, ['ui']);
  assert.deepEqual([report.verdict, page.check.verdict], ['ISSUES', 'ISSUES']);

  // The reviewer's verdict is scripted; the proof is the kit's own run of its test on the commit.
  assert.equal(review.runs.length, 1);
  assert.deepEqual([review.runs[0].status, review.runs[0].decision, review.runs[0].result], ['done', 'concerns', 'fail']);
  assert.deepEqual(review.runs[0].proofs.map((proof) => [proof.id, proof.status]), [['F1', 'proven']]);
  const [reviewer] = page.reviewers;
  assert.deepEqual(reviewer.findings.map((f) => [f.id, f.class, f.proven === true, f.proof]), [['F1', 'act_on', true, 'proven'], ['F2', 'consider', false, null]]);
  assert.match(reviewer.summary, /^A reviewer written by hand for this example, not a model[.]/, 'the page says who the reviewer is');

  // The file of the highest risk is first, and it is the one with the defect.
  assert.deepEqual(page.files.map((file) => [file.path, file.risk?.risk ?? null]), [['src/todos.mjs', 'high'], ['src/server.mjs', 'medium']]);
  assert.ok(page.files[0].lines.some((line) => line.includes('nextId = items.size + 1')));
  // The finding says the line, and the line it says is the one with the defect: counted from the hunk it is in.
  assert.deepEqual([reviewer.findings[0].file, reviewer.findings[0].where, reviewer.findings[0].line], ['src/todos.mjs', 'changed', 65]);
  let at = 0;
  let defect = null;
  for (const line of page.files[0].lines) {
    if (line.startsWith('@@')) at = Number(line.split('+')[1].split(',')[0]) - 1;
    else if (!line.startsWith('-')) {
      at++;
      if (line.includes('nextId = items.size + 1')) defect = at;
    }
  }
  assert.equal(defect, reviewer.findings[0].line);
  assert.deepEqual(page.files.map((file) => file.findings.map((n) => n.id)), [['F1'], ['F2']]);

  // The example pages in the repository are that page, the hashes and the times of their own run aside.
  for (const language of ['en', 'zh-TW']) {
    const file = path.join(KIT, 'examples', 'review-page', `${EXAMPLE_TASK}.${language}.html`);
    const html = readFileSync(file, 'utf8');
    assert.equal(masked(html), masked(`${renderPage({ ...page, language })}${LF}`), `${file} is not the page of the example; run "node tools/make-review-example.mjs"`);
    assert.equal(MACHINE_PATH.test(html), false, `${file} shows a path of a machine`);
    assert.ok(html.includes('A reviewer written by hand for this example, not a model.'));
    assert.ok(html.includes(language === 'en' ? 'and the merge then still needs: 1 review(s) by an agent.' : '但之後合併還缺：1 次 agent 的審查。'));
    assert.ok(html.includes(language === 'en' ? 'Two ways from here:' : '接下來有兩條路：') && html.includes(`asdk review run --task ${EXAMPLE_TASK}`));
  }

  // It lived in its own home: the home it was started with has no record and no settings.
  assert.equal(existsSync(path.join(sb.home, '.agentic-metrics')), false);
  assert.equal(existsSync(path.join(sb.home, '.claude')), false);
  assert.ok(existsSync(path.join(root, 'person', '.agentic-metrics')));
});
