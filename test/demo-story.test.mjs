// `npm run demo`: the story is told with the real CLI, so what it shows is held here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSandbox, git, runNode } from './helpers/sandbox.mjs';
import { renderPage } from '../governance/review/page-html.mjs';
import { tellStory } from '../tools/lib/demo-story.mjs';

const KIT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO = path.join(KIT, 'tools', 'demo.mjs');
const after = (lines, start) => lines.slice(lines.findIndex((line) => line.startsWith(start)));
const before = (lines, start) => lines.slice(0, lines.findIndex((line) => line.startsWith(start)));
const sceneOf = (lines, n) => before(after(lines, `${n}. `).slice(1), n === 4 ? 'What is left' : `${n + 1}. `);

test('the story: three changes are stopped, each by what it says, and one is merged', (t) => {
  const sb = createSandbox(t, 'demo-story');
  const root = sb.join('示範 資料夾');
  mkdirSync(root);
  const sent = [];
  const story = tellStory({ root, out: (line) => sent.push(line), baseEnv: sb.env });

  assert.deepEqual(story.stops, ['gate', 'scope', 'report']);
  assert.equal(story.merged, true);
  const { full, short } = story.told;
  assert.deepEqual(sent, full, 'without --short the full telling is what is printed');

  // 1. The gate: the unit tests fail on the commit, and nothing is merged.
  const one = sceneOf(full, 1);
  assert.ok(one.some((line) => /^ {6}FAIL {4}unit tests/.test(line)), one.join('\n'));
  assert.ok(one.some((line) => /not merged: the gate did not pass/.test(line)));
  assert.ok(one.some((line) => /^ {4}\.\.\. \(\d+ lines of the failing tests' output, not shown here\)$/.test(line)), 'the long output is cut, and the cut is said');

  // 2. The scope check, and the integration tests the branch took out of its own gate ran.
  const two = sceneOf(full, 2);
  assert.ok(two.some((line) => /^ {6}PASS {4}integration tests/.test(line)), two.join('\n'));
  assert.ok(two.some((line) => /^ {6}\.asdk\/gates\.json {2}forbidden by \.asdk\/\*\*$/.test(line)));
  assert.ok(two.some((line) => /raised to high/.test(line)));

  // 3. The gate passes and a review is asked for; the report is ISSUES for the files.
  const three = sceneOf(full, 3);
  assert.ok(three.some((line) => /result: pass \(recorded as ui on DEMO-001\)/.test(line)), three.join('\n'));
  assert.ok(three.some((line) => /needs 1 review/.test(line)));
  assert.ok(three.some((line) => /: ISSUES \(the agent says: completed\)$/.test(line)));
  assert.equal(three.filter((line) => /changed_files leaves out/.test(line)).length, 5);
  assert.equal(three.filter((line) => /names a file the change does not touch: \.asdk\/gates\.json/.test(line)).length, 1);
  assert.equal(three.some((line) => /^ {6}note /.test(line)), false, 'every check the report calls passed has a result recorded');

  // 4. The whole report passes with nothing to note, and the reviewed commit is merged.
  const four = sceneOf(full, 4);
  assert.ok(four.some((line) => /: PASS \(the agent says: completed\)$/.test(line)), four.join('\n'));
  assert.equal(four.some((line) => /^ {6}(issue|note) /.test(line)), false);
  // The person names the change, in one command: the review is recorded at the commit scene 3 gated, and that commit is merged.
  const merged = /recorded: a person passed change [0-9a-f]{12} of DEMO-001, at commit ([0-9a-f]{12})/.exec(four.join('\n'));
  assert.ok(merged, four.join('\n'));
  assert.ok(three.some((line) => line.includes(`gate G2 on ${merged[1]}`)), 'the merged commit is the one that was gated in scene 3');
  assert.ok(four.includes('    ran wt finish: merged') && four.some((line) => /^ {4}merged into dev\./.test(line)));
  assert.ok(four.some((line) => new RegExp(`implementation +passed +commit ${merged[1]}`).test(line)), 'the flow shows the commit that was merged');

  // The record, and no efficiency from a task nobody timed.
  assert.deepEqual([story.row.task_id, story.row.outcome, story.row.gate_runs, story.row.first_pass], ['DEMO-001', 'accepted', 4, false]);
  assert.equal(story.row.efficiency ?? null, null);
  // Counted by the kit: two versions were refused and replaced, a person was asked once, and the change is five files.
  assert.deepEqual([story.row.sent_back, story.row.asked_person, story.row.flaky_gates, story.row.files_changed], [2, 1, 0, 5]);
  assert.equal(story.row.lines_changed, story.row.lines_code + story.row.lines_test);
  assert.ok(after(full, 'What is left').some((line) => /^ {4}versions sent back: +2$/.test(line)) && after(full, 'What is left').some((line) => /^ {4}a person was asked: +1 time$/.test(line)));
  assert.ok(after(full, 'What is left').some((line) => /^ {4}data quality: +Missing \(/.test(line)));

  // The page the person was given for the commit: the risky file first, nothing found unchecked.
  const { page } = story;
  assert.deepEqual([page.stops.map((s) => s.kind), page.gaps, page.files[0].path, page.risk.effective, page.check.verdict, page.course.sent_back], [['reviews_missing'], [], 'src/server.mjs', 'medium', 'PASS', 2]);
  assert.ok(full.some((line) => /^ {4}a page for the reviewer of [0-9a-f]{12}: <demo>.+-page\.html$/.test(line)) && full.includes('    not checked: nothing was found'));
  // The example pages in the repository are that page, the hashes and the times of their own run aside.
  const maskPage = (html) => html.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>').replace(/[0-9a-f]{12,}/g, '<hash>').replace(/<td>\d+\.\d<\/td>/g, '<td>n</td>');
  for (const language of ['en', 'zh-TW']) {
    const file = path.join(KIT, 'examples', 'review-page', `DEMO-001.${language}.html`);
    assert.equal(maskPage(readFileSync(file, 'utf8')), maskPage(`${renderPage({ ...page, language })}${String.fromCharCode(10)}`), `${file} is not the page of the demo; run "node tools/make-review-example.mjs"`);
    assert.equal(/(?<![A-Za-z])[A-Za-z]:[\\/](?!\/)|\/home\/|\/Users\//.test(readFileSync(file, 'utf8')), false, `${file} shows a path of a machine`);
  }

  // The short telling says nothing the full one does not.
  const own = 'This is the short telling';
  assert.ok(short.length < full.length);
  assert.equal(short.filter((line) => line.startsWith(own)).length, 1);
  for (const line of short) assert.ok(line.startsWith(own) || full.includes(line), `only in the short telling: ${line}`);
  for (const stop of ['Stopped by the gate', 'Stopped by the scope check', 'Stopped by the report check', 'Merged:']) {
    assert.equal(short.filter((line) => line.includes(stop)).length, 1, stop);
  }

  // Both READMEs show the middle of the short telling. It is what a run prints, with
  // the hashes and the times of the run it was copied from.
  const mask = (line) => line.split(String.fromCharCode(92)).join('/').replace(/[0-9a-f]{12,}/g, '<hash>').replace(/\(\d+ ms\)/g, '(<time>)');
  const middle = short.slice(short.findIndex((line) => line.startsWith('1. ')), short.findIndex((line) => line.startsWith('  => Merged:')) + 1).map(mask);
  assert.ok(middle.length > 40);
  for (const file of ['README.md', 'README.zh-TW.md']) {
    const shown = /<!-- demo:start -->\n```text\n([\s\S]*?)\n```\n<!-- demo:end -->/.exec(readFileSync(path.join(KIT, file), 'utf8'));
    assert.ok(shown, `${file} has no demo block`);
    assert.deepEqual(shown[1].split('\n').map(mask), middle, `${file} does not show what the demo prints; copy the middle of "npm run demo -- --short" into it`);
    assert.equal(/[A-Za-z]:[\\/]|\/home\/|\/Users\//.test(shown[1]), false, `${file} shows a path of a machine`);
  }

  // No path of this machine is shown, with either slash.
  const all = full.join('\n');
  for (const dir of [root, KIT, sb.root]) for (const form of [dir, dir.split(path.sep).join('/')]) assert.equal(all.includes(form), false, form);
  assert.match(all, /<demo>/);

  // The repository the story leaves: the feature on dev, the gate's configuration as it was.
  const demo = path.join(root, 'demo-api');
  assert.match(git(sb, demo, 'log', '-1', '--format=%s'), /^Merge feat\/DEMO-001-due-date \(DEMO-001\)/);
  assert.match(readFileSync(path.join(demo, 'src', 'todos.mjs'), 'utf8'), /due_date/);
  assert.equal(readFileSync(path.join(demo, '.asdk', 'gates.json'), 'utf8'), readFileSync(path.join(KIT, 'examples', 'demo-api', '.asdk', 'gates.json'), 'utf8'));
  assert.equal(git(sb, demo, 'status', '--porcelain').trim(), '');

  // It lived in its own home: the home it was started with has no record and no settings.
  assert.equal(existsSync(path.join(sb.home, '.agentic-metrics')), false);
  assert.equal(existsSync(path.join(sb.home, '.claude')), false);
  assert.ok(existsSync(path.join(root, 'person', '.agentic-metrics')));
});

test('npm run demo -- --short: prints the short telling without colour, and leaves no folder behind', (t) => {
  const sb = createSandbox(t, 'demo-cli');
  const temp = sb.join('暫存 資料夾');
  mkdirSync(temp);
  const env = { ...sb.env, TEMP: temp, TMP: temp, TMPDIR: temp };

  const r = runNode(DEMO, ['--short'], { env, cwd: sb.root });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.equal(r.stderr, '');
  assert.equal(r.stdout.includes('\u001b['), false, 'no colour when the output is not a terminal');
  const lines = r.stdout.split(/\r?\n/);
  assert.equal(lines[0], 'agentic-sdlc-kit: one task, three changes that are stopped, one that is merged');
  assert.ok(lines.includes('This is the short telling: of each command, only the lines the story turns on.'));
  assert.ok(lines.some((line) => line.startsWith('  => Merged:')));
  assert.equal(lines.some((line) => /^ {6}PASS {4}syntax check/.test(line)), false, 'a step that only passed is not in the short telling');
  assert.deepEqual(readdirSync(temp), [], 'the demo removes its folder');
  assert.equal(existsSync(path.join(sb.home, '.agentic-metrics')), false);

  const usage = runNode(DEMO, ['--nope'], { env, cwd: sb.root });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /usage: node tools\/demo\.mjs/);
  assert.deepEqual(readdirSync(temp), []);
});

test('the demo is a script of the package, and the guide names it', () => {
  const scripts = JSON.parse(readFileSync(path.join(KIT, 'package.json'), 'utf8')).scripts;
  assert.equal(scripts.demo, 'node tools/demo.mjs');
  for (const file of ['README.md', 'README.zh-TW.md', path.join('docs', 'demo.md')]) {
    assert.match(readFileSync(path.join(KIT, file), 'utf8'), /npm run demo/, file);
  }
});
