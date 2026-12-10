// R4: the page a person reads when the kit asks them to review a commit.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSandbox, git, runAsdk } from '../../test/helpers/sandbox.mjs';
import { setupDemo } from '../../tools/lib/demo.mjs';
import { loadConfig, saveConfig } from '../../collector/lib/registry.mjs';
import { startTask, verifyTask } from '../../collector/lib/tasks.mjs';
import { checkTaskReport } from '../../orchestration/lib/report-check.mjs';
import { finishWorktree, newWorktree } from '../../orchestration/lib/worktree.mjs';
import { escapeHtml, renderPage } from '../review/page-html.mjs';
import { filesOfDiff, MAX_FILE_LINES, MAX_LINE_CHARS, pageModel, writeReviewPage } from '../review/page.mjs';
import { runReview } from '../review/run.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'fixtures', 'fake-reviewer.mjs');
const claude = { command: process.execPath, args: [FAKE] };
const LF = String.fromCharCode(10);
const SECTIONS = ['asked', 'why', 'gaps', 'reviewers', 'diff', 'machines', 'agent', 'course', 'commands'];
const sectionOf = (html, id) => html.slice(html.indexOf(`<section id="${id}">`), html.indexOf('</section>', html.indexOf(`<section id="${id}">`)));

/** A demo with DEMO-001 started and a change in its worktree that touches the HTTP layer and no test. */
function setup(t, label, { language = null, high = null } = {}) {
  const sb = createSandbox(t, label);
  const repo = sb.join('專案 demo-api');
  const env = { ...sb.env, FAKE_REVIEW_MODE: 'prove' };
  setupDemo(env, { target: repo });
  const config = loadConfig(env);
  config.worktrees = { root: sb.join('工作 樹') };
  saveConfig(env, config);
  if (high) {
    // A rule of the project that makes these paths high risk: its policy then asks for an agent and a person.
    const file = path.join(repo, '.asdk', 'risk-paths.json');
    const rules = JSON.parse(readFileSync(file, 'utf8'));
    rules.rules.push({ paths: high, risk: 'high', reason: 'a rule of this test' });
    writeFileSync(file, JSON.stringify(rules, null, 2) + LF);
    git(sb, repo, 'add', '-A');
    git(sb, repo, 'commit', '-q', '-m', 'chore: a high risk path');
  }
  if (language) {
    writeFileSync(path.join(repo, '.asdk', 'review.json'), JSON.stringify({ schema_version: 1, language }));
    git(sb, repo, 'add', '-A');
    git(sb, repo, 'commit', '-q', '-m', 'chore: review language');
  }
  startTask(env, { taskId: 'DEMO-001', cwd: repo, type: 'feature', risk: 'low', title: 'Add due dates <b>now</b>', estimateHours: 6, profile: 'max' });
  const wt = newWorktree(env, { taskId: 'DEMO-001' }).path;
  const server = path.join(wt, 'src', 'server.mjs');
  writeFileSync(server, `${readFileSync(server, 'utf8')}// <script>alert("x")</script>${LF}// ${'long '.repeat(100)}${LF}`);
  writeFileSync(path.join(wt, 'src', 'big.mjs'), Array.from({ length: 450 }, (_, i) => `export const v${i} = ${i};`).join(LF) + LF);
  git(sb, wt, 'add', '-A');
  git(sb, wt, 'commit', '-q', '-m', 'feat: DEMO-001');
  return { sb, env, repo, wt, sha: git(sb, wt, 'rev-parse', 'HEAD').trim() };
}

test('a diff is cut into its files, with what each adds and deletes', () => {
  const diff = [
    'diff --git a/src/a.mjs b/src/a.mjs',
    'index 1..2 100644',
    '--- a/src/a.mjs',
    '+++ b/src/a.mjs',
    '@@ -1,2 +1,2 @@',
    ' keep',
    '-old',
    '+new',
    'diff --git a/gone.txt b/gone.txt',
    'deleted file mode 100644',
    '--- a/gone.txt',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-bye',
    'diff --git a/old name.md b/new name.md',
    'similarity index 100%',
    'rename from old name.md',
    'rename to new name.md',
    'diff --git a/logo.png b/logo.png',
    'new file mode 100644',
    'Binary files /dev/null and b/logo.png differ',
  ].join(LF);
  assert.deepEqual(
    filesOfDiff(diff).map((f) => [f.path, f.added, f.deleted, f.lines.length, f.binary]),
    [['src/a.mjs', 1, 1, 4, false], ['gone.txt', 0, 1, 2, false], ['new name.md', 0, 0, 0, false], ['logo.png', 0, 0, 0, true]],
  );
  assert.deepEqual(filesOfDiff(''), []);
  assert.equal(escapeHtml(`<a href="x" onclick='y'>&</a>`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
});

test('the page of a commit that waits for a review: what is asked, why, what was not checked, the risky file first', (t) => {
  const { sb, env, repo, wt, sha } = setup(t, 'page-full');
  assert.equal(finishWorktree(env, { taskId: 'DEMO-001' }).reason, 'reviews');

  const now = new Date('2030-05-06T07:08:09Z');
  const { file, model } = writeReviewPage(env, { taskId: 'DEMO-001', now });
  assert.ok(file.endsWith(path.join('reviews', 'demo-api', 'DEMO-001', `${sha.slice(0, 12)}-page.html`)) && existsSync(file));
  assert.deepEqual([model.head, model.integration, model.language, model.generated_at], [sha, 'dev', 'en', '2030-05-06T07:08:09.000Z']);
  assert.deepEqual(model.stops, [{ kind: 'reviews_missing', short: { agent: 0, human: 0, any: 1 } }]);
  assert.deepEqual([model.risk.declared, model.risk.effective, model.risk.matches.map((m) => m.path)], ['low', 'medium', ['src/server.mjs']]);
  assert.deepEqual([model.rule.gate, model.rule.reviews.any, model.rule.passes], ['G2', 1, 0]);
  assert.deepEqual(model.gaps.map((g) => g.kind), ['risk_without_test', 'no_report_checked', 'no_verification']);
  assert.deepEqual(model.gaps[0].items, ['src/server.mjs']);

  // The file a risk rule names is first; a long file and a long line are cut, and the cut is said.
  assert.deepEqual(model.files.map((f) => [f.path, f.kind, Boolean(f.risk)]), [['src/server.mjs', 'code', true], ['src/big.mjs', 'code', false]]);
  const big = model.files[1];
  assert.deepEqual([big.lines.length, big.cut, big.added], [MAX_FILE_LINES, 451 - MAX_FILE_LINES, 450]);
  assert.ok(model.files[0].lines.some((line) => line.endsWith(' …') && line.length === MAX_LINE_CHARS + 2));
  assert.deepEqual([model.gate.name, model.gate.result, model.scope.outside.length, model.check, model.report, model.reviewers], ['G2', 'pass', 0, null, null, []]);
  assert.deepEqual([model.course.gate_runs, model.course.sent_back, model.course.conflicts, model.course.asked_person], [1, 0, 0, 1]);

  // The HTML: the sections in their order, nothing an agent or a file wrote taken as markup, nothing from elsewhere.
  const html = readFileSync(file, 'utf8');
  assert.deepEqual([...html.matchAll(/<section id="([a-z]+)">/g)].map((m) => m[1]), SECTIONS);
  assert.ok(html.startsWith('<!doctype html>') && html.includes('<html lang="en">'));
  assert.ok(html.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;') && html.includes('Add due dates &lt;b&gt;now&lt;/b&gt;'));
  for (const never of ['<script', '<b>now', '<link', '<img', '<iframe', ' src=', ' href=', '@import', 'url(']) assert.equal(html.includes(never), false, never);
  assert.equal(html.includes(sb.root) || html.includes(repo) || html.includes(wt), false, 'no folder of this machine is on the page');
  assert.match(sectionOf(html, 'asked'), /Whether commit [0-9a-f]{12} of DEMO-001 may be merged into dev\./);
  assert.ok(sectionOf(html, 'asked').includes('Still needed before the merge: 1 review(s) by an agent or a person.'));
  assert.ok(sectionOf(html, 'why').includes('The task was declared low risk. Paths it changes raise it to medium.') && sectionOf(html, 'why').includes('public HTTP contract'));
  assert.ok(sectionOf(html, 'gaps').includes('The change touches paths that raise the risk, and changes no test file:'));
  assert.ok(sectionOf(html, 'reviewers').includes('No reviewer agent has reviewed this commit'));
  assert.deepEqual([...sectionOf(html, 'diff').matchAll(/<details( open)?><summary><code>([^<]+)<\/code>/g)].map((m) => [m[2], Boolean(m[1])]), [['src/server.mjs', true], ['src/big.mjs', false]]);
  assert.ok(sectionOf(html, 'diff').includes(`${451 - MAX_FILE_LINES} more line(s) are not shown. See them with: git diff `));
  assert.ok(sectionOf(html, 'machines').includes('Gate G2: pass') && sectionOf(html, 'machines').includes('Scope: all 2 changed file(s) are inside the scope of the brief.'));
  assert.ok(sectionOf(html, 'agent').includes('No report of the agent was checked'));
  // The commands name the change the page shows. Where its id cannot be told they name the commit, as before.
  assert.match(model.change, /^[0-9a-f]{40}$/);
  assert.ok(sectionOf(html, 'commands').includes(`asdk flow approve DEMO-001 --change ${model.change.slice(0, 12)}`) && sectionOf(html, 'commands').includes(`asdk flow refuse DEMO-001 --change ${model.change.slice(0, 12)} --reason`));
  assert.ok(sectionOf(html, 'commands').includes(`The change on this page is ${model.change.slice(0, 12)}.`) && !sectionOf(html, 'commands').includes('asdk task verify'));
  assert.ok(html.indexOf('asdk flow approve') > html.indexOf('<section id="course">'), 'the commands come after everything else');
  const byCommit = sectionOf(renderPage({ ...model, change: null }), 'commands');
  assert.ok(byCommit.includes(`asdk task verify DEMO-001 --check review --result pass --executor human --sha ${sha}`) && byCommit.includes('asdk wt finish DEMO-001') && !byCommit.includes('asdk flow'));
  // How the task went counts versions of the change, as the report does, and says the stops for a conflict.
  const rows = sectionOf(html, 'course').split('<tr>').slice(2).map((row) => row.split('</td>').slice(0, 2).map((cell) => cell.slice(cell.lastIndexOf('>') + 1)));
  assert.deepEqual(rows.slice(0, 5), [['Gate runs', '1'], ['Versions sent back', '0'], ['A gate failed, then passed on the same commit', '0'], ['Stops for a conflict with the integration branch', '0'], ['Versions a person was asked about', '1']]);

  // A reviewer agent with one finding it proved, one it did not, one it only noted; its verdict fails the review.
  runReview(env, { taskId: 'DEMO-001', claude });
  const reviewed = pageModel(env, { taskId: 'DEMO-001' });
  assert.deepEqual(reviewed.stops, [{ kind: 'review_failed' }]);
  assert.deepEqual(reviewed.reviewers[0].findings.map((f) => [f.id, f.class, f.proven, f.proof]), [['F1', 'act_on', true, 'proven'], ['F2', 'consider', false, 'not_reproduced'], ['F3', 'noted', false, null]]);
  const page = renderPage(reviewed);
  assert.ok(sectionOf(page, 'asked').includes('A review of this commit failed. A passing review by you overrules it.'));
  // One review by an agent or a person is asked for: a passing review by a person leaves nothing owed, and the page says it merges.
  assert.deepEqual(reviewed.after_pass, { agent: 0, human: 0, any: 0 });
  assert.ok(sectionOf(page, 'commands').includes('The command then goes on by itself: the gate runs once more on the commit to merge, and it is merged.'));
  assert.equal(page.includes('Two ways from here:') || sectionOf(page, 'commands').includes('asdk review run'), false, 'the review of the person is enough here, and the page sends them nowhere else');
  assert.ok(sectionOf(page, 'reviewers').includes('Reviewer 1 (sonnet): Concerns') && sectionOf(page, 'reviewers').includes('proven by a failing test'));
  assert.ok(sectionOf(page, 'reviewers').indexOf('The list is wrong') < sectionOf(page, 'reviewers').indexOf('A suspected problem that is not there'));
  // The proven finding names a file this commit does not change: the page says so, and no file of the change is moved for it.
  assert.deepEqual(reviewed.reviewers[0].findings.map((f) => [f.id, f.where, f.line]), [['F1', 'unchanged', 20], ['F2', null, null], ['F3', null, null]]);
  assert.ok(sectionOf(page, 'reviewers').includes('<code>src/todos.mjs:20</code> <span class="muted">(this commit does not change that file)</span>'));
  assert.deepEqual(reviewed.files.map((f) => [f.path, f.findings]), [['src/server.mjs', []], ['src/big.mjs', []]]);

  // The agent's report, checked: what it leaves open and where it disagrees with the commit are gaps.
  const report = {
    schema_version: 1,
    task_id: 'DEMO-001',
    brief_sha256: '0'.repeat(64),
    agent: { role: 'implementer', tool: 'claude-code' },
    status: 'completed',
    head_sha: sha,
    changed_files: ['src/server.mjs'],
    acceptance: [{ id: 'AC1', status: 'met', evidence: 'saw <it> work' }, { id: 'AC2', status: 'not_verified' }, { id: 'AC3', status: 'met' }],
    checks: [{ check: 'unit', result: 'pass' }, { check: 'ui', result: 'pass' }],
    summary: 'Done & dusted.',
  };
  assert.equal(checkTaskReport(env, { taskId: 'DEMO-001', text: JSON.stringify(report) }).verdict, 'ISSUES');
  const checked = pageModel(env, { taskId: 'DEMO-001' });
  const gaps = Object.fromEntries(checked.gaps.map((g) => [g.kind, g.items]));
  assert.deepEqual(Object.keys(gaps), ['risk_without_test', 'criteria_open', 'report_disagrees', 'claims_unrecorded', 'no_verification']);
  assert.deepEqual([gaps.criteria_open, gaps.claims_unrecorded], [['AC2: not_verified'], ['ui']]);
  assert.ok(gaps.report_disagrees.some((item) => item.endsWith(': src/big.mjs')) && gaps.report_disagrees.every((item) => !/^[a-z_]+:/.test(item)), 'said in a sentence, not as a code');
  assert.deepEqual([checked.check.verdict, checked.report.summary, checked.criteria.length], ['ISSUES', 'Done & dusted.', 3]);
  const agent = sectionOf(renderPage(checked), 'agent');
  assert.ok(agent.includes('Done &amp; dusted.') && agent.includes('saw &lt;it&gt; work') && agent.includes('<code>not_verified</code>') && agent.includes('accept an optional due_date'));

  // The integration branch moves on, and somebody edits the worktree: both are said.
  writeFileSync(path.join(repo, 'NOTES.md'), `# notes${LF}`);
  git(sb, repo, 'add', '-A');
  git(sb, repo, 'commit', '-q', '-m', 'docs: notes on dev');
  writeFileSync(path.join(wt, 'scratch.txt'), 'later');
  const moved = Object.fromEntries(pageModel(env, { taskId: 'DEMO-001' }).gaps.map((g) => [g.kind, g.items]));
  assert.deepEqual([moved.behind, moved.uncommitted], [['1'], []]);
  assert.ok(renderPage(pageModel(env, { taskId: 'DEMO-001' })).includes('1 commit(s) were merged into dev after this one was made.'));

  // A person overrules the reviewer: nothing is missing any more, and the page says so.
  verifyTask(env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'human', sha });
  const settled = pageModel(env, { taskId: 'DEMO-001' });
  assert.deepEqual([settled.stops, settled.rule.passes], [[], 1]);
  assert.ok(sectionOf(renderPage(settled), 'asked').includes('Nothing is missing: asdk wt finish would merge this commit.'));
});

test('where the rule asks for an agent and a person, the page says what a passing review by a person leaves owed', (t) => {
  const { env, sha } = setup(t, 'page-high', { high: ['src/server.mjs'] });
  assert.equal(finishWorktree(env, { taskId: 'DEMO-001' }).reason, 'reviews');
  const owed = { agent: 1, human: 0, any: 0 };

  // No review yet: both are missing, and the commands do not promise a merge after the person's review.
  const waiting = pageModel(env, { taskId: 'DEMO-001' });
  assert.deepEqual([waiting.risk.effective, waiting.rule.reviews, waiting.stops, waiting.after_pass], ['high', { any: 0, agent: 1, human: 1 }, [{ kind: 'reviews_missing', short: { agent: 1, human: 1, any: 0 } }], owed]);
  const first = renderPage(waiting);
  assert.ok(sectionOf(first, 'asked').includes('Still needed before the merge: 1 review(s) by an agent, 1 review(s) by a person.'));
  assert.ok(sectionOf(first, 'commands').includes('A passing review by you is not enough for the merge: it still needs 1 review(s) by an agent.'));
  assert.equal(sectionOf(first, 'commands').includes('The command then goes on by itself'), false);
  // The command of the review they cannot give is there, before theirs; nothing failed, so there are no two ways.
  const before = (html, a, b) => html.indexOf(a) >= 0 && html.indexOf(a) < html.indexOf(b);
  assert.ok(before(sectionOf(first, 'commands'), 'asdk review run --task DEMO-001', 'asdk flow approve'));
  assert.equal(first.includes('Two ways from here:'), false);

  // The reviewer agent does not accept the commit. A person can overrule that, and is not a review by an agent.
  runReview(env, { taskId: 'DEMO-001', claude });
  const failed = pageModel(env, { taskId: 'DEMO-001' });
  assert.deepEqual([failed.stops, failed.after_pass], [[{ kind: 'review_failed' }], owed]);
  const second = renderPage(failed);
  assert.ok(sectionOf(second, 'asked').includes('A passing review by you overrules it, and the merge then still needs: 1 review(s) by an agent.'));
  assert.equal(sectionOf(second, 'asked').includes('overrules it.'), false, 'not the sentence of a rule that one review satisfies');
  assert.ok(sectionOf(second, 'commands').includes('it still needs 1 review(s) by an agent. The command says what is still owed when it stops.'));
  // What ends it is said: another commit, or this one with the agent's review first and the person's after it.
  assert.ok(sectionOf(second, 'asked').includes('Two ways from here:<ul><li>The change is changed.') && sectionOf(second, 'asked').includes('A reviewer agent reviews it again first (asdk review run --task DEMO-001).'));
  assert.ok(before(sectionOf(second, 'commands'), 'asdk review run --task DEMO-001', 'asdk flow approve'));
  const chinese = renderPage({ ...failed, language: 'zh-TW' });
  assert.ok(sectionOf(chinese, 'asked').includes('接下來有兩條路：') && sectionOf(chinese, 'commands').includes('先補上合併需要的 agent 審查。'));
  assert.ok(sectionOf(chinese, 'asked').includes('1 次 agent 的審查') && sectionOf(chinese, 'commands').includes('1 次 agent 的審查'));

  // And so it is: the person passes the commit, and wt finish still asks for the agent's review.
  verifyTask(env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'human', sha });
  const after = finishWorktree(env, { taskId: 'DEMO-001' });
  assert.deepEqual([after.merged, after.reason, after.reviews.missing], [false, 'reviews', ['1 agent review(s)']]);
  assert.deepEqual(pageModel(env, { taskId: 'DEMO-001' }).stops, [{ kind: 'reviews_missing', short: owed }]);

  // The second way, as the page says it. A review that fails after the person's blocks the merge again;
  runReview(env, { taskId: 'DEMO-001', claude });
  assert.deepEqual(pageModel(env, { taskId: 'DEMO-001' }).stops, [{ kind: 'review_failed' }]);
  assert.equal(finishWorktree(env, { taskId: 'DEMO-001' }).merged, false);
  // the agent's review first and the person's after it, and the commit is merged.
  assert.equal(runReview({ ...env, FAKE_REVIEW_MODE: 'accept' }, { taskId: 'DEMO-001', claude }).runs[0].result, 'pass');
  assert.deepEqual(pageModel(env, { taskId: 'DEMO-001' }).stops, [{ kind: 'review_failed' }], 'the failed review still stands');
  verifyTask(env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'human', sha });
  assert.deepEqual(pageModel(env, { taskId: 'DEMO-001' }).stops, []);
  assert.equal(finishWorktree(env, { taskId: 'DEMO-001' }).merged, true);
});

test('a file that a finding names comes before the other files, open and marked; a line the file has not is not shown', (t) => {
  const { sb, env, wt } = setup(t, 'page-named');
  // A file that would come before the long one by its name, and that nothing names.
  writeFileSync(path.join(wt, 'src', 'also.mjs'), `export const also = true;${LF}`);
  git(sb, wt, 'add', '-A');
  git(sb, wt, 'commit', '-q', '-m', 'feat: one file more');
  assert.equal(finishWorktree(env, { taskId: 'DEMO-001' }).reason, 'reviews');
  assert.deepEqual(pageModel(env, { taskId: 'DEMO-001' }).files.map((f) => f.path), ['src/server.mjs', 'src/also.mjs', 'src/big.mjs']);

  runReview({ ...env, FAKE_REVIEW_MODE: 'named' }, { taskId: 'DEMO-001', claude });
  const model = pageModel(env, { taskId: 'DEMO-001' });
  const places = Object.fromEntries(model.reviewers[0].findings.map((f) => [f.id, [f.file, f.where, f.line]]));
  assert.deepEqual(places, { F1: ['src/big.mjs', 'changed', 3], F2: ['src/big.mjs', 'changed', null], F3: ['src/nowhere.mjs', 'absent', null], F4: ['src', null, null] });
  // The file a risk rule names stays first; the file two findings name is next.
  assert.deepEqual(model.files.map((f) => [f.path, f.findings.map((n) => n.id)]), [['src/server.mjs', []], ['src/big.mjs', ['F1', 'F2']], ['src/also.mjs', []]]);

  const html = renderPage(model);
  const diff = sectionOf(html, 'diff');
  assert.ok(diff.includes('Files that a risk rule names come first, then files that a finding of a reviewer names.'));
  const blocks = diff.split('<details').slice(1).map((block) => [block.startsWith(' open>'), block.includes('finding F1'), block.includes('finding F2')]);
  assert.deepEqual(blocks, [[true, false, false], [true, true, true], [false, false, false]]);
  const said = sectionOf(html, 'reviewers');
  assert.ok(said.includes('<code>src/big.mjs:3</code>') && said.includes('<code>src/big.mjs</code>') && said.includes('9999') === false, 'a line the file has not is not shown');
  assert.ok(said.includes('<code>src/nowhere.mjs</code> <span class="muted">(this commit has no file of that name)</span>'));
  assert.ok(said.includes('<code>src</code>') && said.includes('<code>src</code> <span') === false, 'nothing is said of a folder');

  // Two reviewers can each have an F1: the mark on the file then says whose it is.
  const two = renderPage({ ...model, reviewers: [...model.reviewers, { ...model.reviewers[0], reviewer: 2 }], language: 'zh-TW' });
  assert.ok(sectionOf(two, 'diff').includes('Reviewer 1 的發現 F1') && diff.includes('of reviewer') === false);
  assert.ok(sectionOf(two, 'reviewers').includes('這個 commit 裡沒有這個名稱的檔案'));
});

test('the page in Traditional Chinese, by the review language of the project; an unknown language is English', (t) => {
  const { env } = setup(t, 'page-zh', { language: 'zh-TW' });
  finishWorktree(env, { taskId: 'DEMO-001' });
  runReview(env, { taskId: 'DEMO-001', claude });
  const model = pageModel(env, { taskId: 'DEMO-001' });
  assert.equal(model.language, 'zh-TW');
  const html = renderPage(model);
  assert.ok(html.includes('<html lang="zh-Hant">'));
  assert.deepEqual([...html.matchAll(/<h2>([^<]+)<\/h2>/g)].map((m) => m[1]), ['要你決定什麼', '為什麼要你看', '沒被驗到的', 'Reviewer agent', '改動內容', '機器檢查過什麼', 'agent 自己怎麼說', '這個任務的經過', '決定之後']);
  assert.ok(sectionOf(html, 'asked').includes('這個 commit 有一次審查沒有通過。你的審查通過可以推翻它。'));
  assert.ok(sectionOf(html, 'why').includes('任務宣告的風險是 low，改到的路徑把它拉高到 medium。'));
  assert.ok(sectionOf(html, 'gaps').includes('改到了會拉高風險的路徑，但這次改動沒有任何測試檔：'));
  assert.ok(sectionOf(html, 'reviewers').includes('已用失敗的測試證明'), 'the labels of a finding are those of the reviewer note');
  assert.ok(renderPage({ ...model, language: 'xx-YY' }).includes('<h2>What you are asked</h2>'));
  assert.ok(renderPage({ ...model, language: 'zh' }).includes('<h2>要你決定什麼</h2>') === false, 'only the languages the kit has are used');
});

test('a page for every gap, and for a commit of which the kit knows next to nothing', () => {
  const bare = {
    language: 'en',
    generated_at: '2030-01-01T00:00:00.000Z',
    task: { id: 'DEMO-009', title: null, type: 'docs', project: 'demo-web' },
    head: 'a'.repeat(40),
    base: 'b'.repeat(40),
    integration: 'main',
    stops: [{ kind: 'gate' }, { kind: 'scope', count: 2 }],
    risk: { declared: 'high', effective: 'high', matches: [] },
    rule: null,
    gaps: [
      { kind: 'no_gate', items: [] },
      { kind: 'no_brief', items: [] },
      { kind: 'brief_unreadable', items: ['briefs/DEMO-009.json is not valid JSON'] },
      { kind: 'behind', items: ['3'] },
      { kind: 'uncommitted', items: [] },
    ],
    reviewers: [{ reviewer: 1, model: 'sonnet', status: 'failed', problem: 'the answer held no JSON object' }],
    files: [{ path: 'logo.png', lines: [], added: 0, deleted: 0, binary: true, kind: 'other', risk: null, outside: { path: 'logo.png', reason: 'not_allowed' }, cut: 0 }],
    size: { files: 1, lines_added: 0, lines_deleted: 0, lines_code: 0, lines_test: 0, lines_docs: 0, lines_config: 0 },
    gate: null,
    evidence: null,
    scope: null,
    check: null,
    report: null,
    criteria: [],
    course: { gate_runs: 0, sent_back: null, flaky_gates: 0, asked_person: null },
  };
  const html = renderPage(bare);
  assert.ok(html.includes('<title>Review of DEMO-009</title>'));
  for (const sentence of [
    'No gate has passed on this commit.',
    '2 changed file(s) are outside the scope of the task&#39;s brief. A passing review by you accepts them.',
    'The task was declared high risk, and no path it changes raises that.',
    'The project has no merge policy, so nothing asks for a review.',
    'The task has no brief on the integration branch',
    'The brief of the task cannot be read:',
    '3 commit(s) were merged into main after this one was made.',
    'gave no usable verdict: the answer held no JSON object',
    'A file git takes as binary; its content is not shown.',
    'outside the scope',
    'No gate ran on this commit.',
    'Scope: not checked, the task has no brief.',
  ]) assert.ok(html.includes(sentence), sentence);
  assert.ok(sectionOf(html, 'course').includes('<td>–</td>'), 'what is not known is not shown as zero');
  assert.ok(sectionOf(html, 'course').includes('<td>Stops for a conflict with the integration branch</td><td>–</td>'), 'a task from before conflicts were recorded');
  assert.ok(sectionOf(renderPage({ ...bare, gaps: [] }), 'gaps').includes('Nothing was found.'));
});

test('asdk wt finish says where the page is when it stops for a person; asdk review page writes it again', (t) => {
  const { sb, env, repo, wt, sha } = setup(t, 'page-cli');
  const asdk = (args) => runAsdk(sb, args, { cwd: repo, env });
  const stopped = asdk(['wt', 'finish', 'DEMO-001']);
  assert.equal(stopped.status, 1);
  const said = /^a page for the reviewer: (.+)$/m.exec(stopped.stdout)?.[1].trim();
  assert.ok(said && existsSync(said) && said.endsWith(`${sha.slice(0, 12)}-page.html`), stopped.stdout);
  assert.ok(stopped.stdout.trim().endsWith(said), 'after the commands, as the last line');

  const again = asdk(['review', 'page', '--task', 'DEMO-001']);
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(again.stdout.trim().split(/\r?\n/), [`a page for the reviewer of ${sha.slice(0, 12)}: ${said}`, 'not checked: 3 thing(s), listed at its top']);
  const json = JSON.parse(asdk(['review', 'page', '--task', 'DEMO-001', '--json']).stdout);
  assert.deepEqual([json.file, json.head_sha, json.stops, json.gaps], [said, sha, ['reviews_missing'], ['risk_without_test', 'no_report_checked', 'no_verification']]);

  // Outside the scope of the brief: the page is offered there too, and names the file.
  writeFileSync(path.join(wt, 'OUTSIDE.md'), `# no${LF}`);
  git(sb, wt, 'add', '-A');
  git(sb, wt, 'commit', '-q', '-m', 'docs: outside');
  const outside = asdk(['wt', 'finish', 'DEMO-001']);
  const second = /^a page for the reviewer: (.+)$/m.exec(outside.stdout)?.[1].trim();
  assert.ok(second && second !== said, outside.stdout);
  assert.ok(readFileSync(second, 'utf8').includes('1 changed file(s) are outside the scope'), sectionOf(readFileSync(second, 'utf8'), 'asked'));

  // A task that is merged, and one that is not known.
  const head = git(sb, wt, 'rev-parse', 'HEAD').trim();
  verifyTask(env, { taskId: 'DEMO-001', check: 'review', result: 'pass', executor: 'human', sha: head });
  assert.equal(asdk(['wt', 'finish', 'DEMO-001']).status, 0);
  const late = asdk(['review', 'page', '--task', 'DEMO-001']);
  assert.equal(late.status, 1);
  assert.match(late.stderr, /is merged already; the page is for a commit that waits for a person/);
  assert.equal(asdk(['review', 'page', '--task', 'DEMO-404']).status, 2);
});
