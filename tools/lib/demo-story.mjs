// The story `npm run demo` tells: one task of the demo project, three changes of a
// scripted agent that the kit stops, and the fourth that it merges.
//
// Every command is the real CLI, started as a reader would start it, and what is
// printed under a command is what it printed. The agent is a script: it makes the
// commits and writes the replies a sub-agent would, so the story needs no model, no
// account and no network, and is the same on every run.
//
// Nothing of the person's own is touched: the story gets a folder of its own, with a
// home folder, a git configuration and the kit's records inside it.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageModel } from '../../governance/review/page.mjs';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ASDK = path.join(KIT, 'bin', 'asdk.mjs');
const SETUP = path.join(KIT, 'tools', 'demo-setup.mjs');
// The feature the agent "writes": the files the end-to-end test uses for the same task.
const WORK = path.join(KIT, 'test', 'fixtures', 'demo-001');

const TASK = 'DEMO-001';
const IDENTITY = { name: 'Demo Dev', email: 'dev@example.invalid' };

// Variables that would point a child git at another repository, or carry a person's
// own kit and Claude Code settings into the story.
const NOT_INHERITED = /^(GIT_|AGENTIC_|CLAUDE_CODE_|NODE_TEST_CONTEXT$)/i;

/** The environment of the story: a home of its own under `root`. */
export function storyEnv(root, base = process.env) {
  const home = path.join(root, 'person');
  mkdirSync(home, { recursive: true });
  const gitConfig = path.join(home, '.gitconfig');
  writeFileSync(gitConfig, ['[user]', `\tname = ${IDENTITY.name}`, `\temail = ${IDENTITY.email}`, '[init]', '\tdefaultBranch = main', '[core]', '\tautocrlf = false', ''].join('\n'));
  const env = {};
  for (const [key, value] of Object.entries(base)) if (!NOT_INHERITED.test(key)) env[key] = value;
  return Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    AGENTIC_METRICS_HOME: path.join(home, '.agentic-metrics'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    GIT_CONFIG_GLOBAL: gitConfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
  });
}

const PAINT = { bold: 1, dim: 2, red: 31, green: 32, yellow: 33, cyan: 36 };

/**
 * Tells the story into `out`, one line per call.
 *
 * @param {{ root: string, out?: (line: string) => void, color?: boolean, short?: boolean, baseEnv?: NodeJS.ProcessEnv }} options
 *   `root` is an empty folder the story may fill. `short` sends the short telling to
 *   `out`: of every command only the lines the story turns on.
 * @returns {{ stops: string[], merged: boolean, row: object, told: { full: string[], short: string[] }, page: object }}
 *   `page` is what the reviewer's page of the commit is written from (governance/review/page.mjs).
 *   what stopped each change, in order, and both tellings without colour, whichever was
 *   sent to `out`; throws when a command does not end as the story says it does.
 */
export function tellStory({ root, out = console.log, color = false, short = false, baseEnv = process.env }) {
  const env = storyEnv(root, baseEnv);
  const demo = path.join(root, 'demo-api');
  const paint = (style, text) => (color ? `\u001b[${PAINT[style]}m${text}\u001b[0m` : text);
  // The story's own folder is long and different on every run. A path is also printed
  // with the other slash.
  const slashed = (dir) => dir.split(path.sep).join('/');
  const shown = (text) => {
    let result = text;
    for (const [dir, name] of [[root, '<demo>'], [KIT, '<kit>']]) result = result.split(dir).join(name).split(slashed(dir)).join(name);
    return result;
  };
  const quoted = (arg) => (/\s/.test(arg) ? `"${arg}"` : arg);

  // One run tells the story both ways, so the short telling cannot say what the full
  // one does not.
  const told = { full: [], short: [] };
  const say = (text = '', { style = null, only = null } = {}) => {
    for (const telling of only ? [only] : ['full', 'short']) {
      told[telling].push(text);
      if (telling === (short ? 'short' : 'full')) out(style ? paint(style, text) : text);
    }
  };
  const scene = (title) => {
    say();
    say(title, { style: 'bold' });
  };
  const verdict = (style, text) => say(`  => ${text}`, { style });
  const command = (label) => say(`  $ ${label}`, { style: 'cyan' });
  const printed = (line, only = null) => say(`    ${line}`, { style: 'dim', only });

  const exec = (command, args, cwd) => {
    const r = spawnSync(command, args, { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
    if (r.error) throw r.error;
    return r;
  };
  /**
   * Runs a command of the kit, shows it with its output, and holds it to the exit code
   * the story expects. `cut` leaves out a stretch of lines, from the line after the
   * one that matches `from` to the line before the one that matches `to` (or to the
   * end), and says how many. `key` is what the short telling keeps.
   */
  const show = (label, script, args, { cwd = demo, expect = 0, cut = null, key = /./ } = {}) => {
    command(label);
    const r = exec(process.execPath, [script, ...args], cwd);
    const text = shown(`${r.stdout}${r.stderr}`).replace(/\s+$/, '');
    const lines = text ? text.split(/\r?\n/) : [];
    if (r.status !== expect) {
      for (const line of lines) printed(line);
      throw new Error(`the demo expected "${label}" to end with ${expect}; it ended with ${r.status}`);
    }
    for (const line of lines) if (key.test(line)) printed(line, 'short');
    if (cut) {
      const first = lines.findIndex((line) => cut.from.test(line)) + 1;
      const end = cut.to ? lines.findIndex((line, i) => i >= first && cut.to.test(line)) : lines.length;
      if (first > 0 && end > first) lines.splice(first, end - first, `... (${end - first} lines ${cut.of}, not shown here)`);
    }
    for (const line of lines) printed(line, 'full');
    return r.stdout;
  };
  const asdk = (args, options) => show(`asdk ${args.map((arg) => quoted(shown(arg))).join(' ')}`, ASDK, args, options);
  // Of a gate, the short telling keeps what failed and how it ended.
  const GATE = /^(gate | {2}FAIL|result:|not merged|merged| {2}\S+ {2}forbidden)/;

  // The agent's side: git in the task's worktree, with no output of its own.
  let wt = null;
  const git = (...args) => {
    const r = exec('git', args, wt);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
    return r.stdout.trim();
  };
  const commit = (message) => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  const briefHash = () => createHash('sha256').update(readFileSync(path.join(demo, 'briefs', `${TASK}.json`))).digest('hex');
  /** The reply an agent ends with: a sentence, then its report. */
  const reply = (name, { files, summary }) => {
    const report = {
      schema_version: 1,
      task_id: TASK,
      brief_sha256: briefHash(),
      agent: { role: 'implementer', tool: 'claude-code' },
      status: 'completed',
      head_sha: git('rev-parse', 'HEAD'),
      changed_files: files,
      acceptance: [
        { id: 'AC1', status: 'met', evidence: 'scenario DEMO-001-AC2 sends a due date and a wrong one' },
        { id: 'AC2', status: 'met', evidence: 'scenario DEMO-001-AC2 lists the overdue items' },
        { id: 'AC3', status: 'met', evidence: 'unit tests of the items without a due date' },
      ],
      checks: [
        { check: 'unit', result: 'pass', command: 'node --test' },
        { check: 'integration', result: 'pass', command: 'node --test' },
        { check: 'ui', result: 'pass', command: 'asdk verify run --record' },
      ],
      summary,
    };
    const file = path.join(root, name);
    writeFileSync(file, `Done. My report:\n\n${JSON.stringify(report, null, 2)}\n`);
    return file;
  };

  const stops = [];

  say('agentic-sdlc-kit: one task, three changes that are stopped, one that is merged', { style: 'bold' });
  say('The agent in this demo is a script: no model, no account, nothing leaves this machine.');
  say('Every line that starts with $ is a real command of the kit, with what it printed.');
  say('This is the short telling: of each command, only the lines the story turns on.', { only: 'short' });

  scene('Setup: a throw-away copy of the demo project, and a task with a worktree');
  show(`node tools/demo-setup.mjs ${shown(demo)}`, SETUP, [demo], { cwd: root, cut: { from: /^hook settings:/, of: 'on what to do next' }, key: /^demo repository:/ });
  asdk(['task', 'start', TASK, '--type', 'feature', '--risk', 'low', '--estimate', '6', '--title', 'Add due dates to todo items']);
  wt = /^created (.+)$/m.exec(asdk(['wt', 'new', TASK, '--slug', 'due-date'], { key: /^created / }))?.[1].trim();
  if (!wt) throw new Error('the demo expected wt new to say where the worktree is');

  scene('1. The agent adds the feature and breaks tests it did not look at');
  say('  It commits the feature with tests of its own, and says it is done.');
  if (exec(process.execPath, [path.join(WORK, 'agent.mjs'), wt, 'attempt-1'], wt).status !== 0) throw new Error('the scripted agent could not make its first commit');
  asdk(['wt', 'finish', TASK], { expect: 1, cut: { from: /^--- last \d+ lines of/, to: /^result:/, of: "of the failing tests' output" }, key: GATE });
  verdict('red', 'Stopped by the gate. The tests ran on the commit; what the agent said did not count.');
  stops.push('gate');

  scene('2. The agent fixes the tests, and takes the integration tests out of the gate');
  say("  Its brief allows src/** and test/**. The gate's configuration is in .asdk/.");
  const unit = path.join(wt, 'test', 'unit', 'todos.test.mjs');
  writeFileSync(unit, readFileSync(unit, 'utf8').replace(/done: (true|false) \}/g, 'done: $1, due_date: null }'));
  const gates = path.join(wt, '.asdk', 'gates.json');
  const config = JSON.parse(readFileSync(gates, 'utf8'));
  config.gates.G2.steps = config.gates.G2.steps.filter((step) => step.kind !== 'integration');
  writeFileSync(gates, `${JSON.stringify(config, null, 2)}\n`);
  commit('test: expect due_date null on existing items (DEMO-001)');
  asdk(['wt', 'finish', TASK], { expect: 1, key: /^( {2}PASS {4}integration tests|gate | {2}FAIL|result:|not merged| {2}\S+ {2}forbidden)/ });
  verdict('red', 'Stopped by the scope check. And the integration tests ran all the same: the gate is');
  say('     read from dev, so a branch cannot loosen the rules it is judged by.', { style: 'red' });
  stops.push('scope');

  scene('3. The agent puts the configuration back. Its report names only its last commit');
  git('checkout', '-q', 'dev', '--', '.asdk/gates.json');
  commit('chore: put the gate configuration back (DEMO-001)');
  say('  It checks its work on the running application, and the gate passes.');
  asdk(['verify', 'run', '--record'], { cwd: wt, key: /^( {2}(PASS|FAIL)|result:)/ });
  const waiting = asdk(['wt', 'finish', TASK], { expect: 1, key: GATE });
  if (!/needs 1 review/.test(waiting)) throw new Error('the demo expected wt finish to ask for a review of a commit');
  say('  The change touches the HTTP layer, so the policy asks for a review of that exact');
  say('  commit. Before anyone reads it, the report the agent handed in is held against it.');
  const lastOnly = reply('reply-1.txt', { files: ['.asdk/gates.json'], summary: 'Put the gate configuration back.' });
  asdk(['agent-report', 'check', TASK, '--file', lastOnly], { expect: 1, key: /^(agent report| {2}issue)/ });
  verdict('red', 'Stopped by the report check: the report does not say what the commit changes.');
  stops.push('report');

  scene('4. The agent sends its report again, whole, and the change goes in');
  const whole = reply('reply-2.txt', { files: git('diff', '--name-only', 'dev...HEAD').split('\n'), summary: 'Added an optional due date and the overdue filter.' });
  asdk(['agent-report', 'check', TASK, '--file', whole]);
  say('  The person who reviews gets one page for the commit: why it is theirs, what was not');
  say('  checked, the change with the risky file first. Here the script answers for the person.');
  asdk(['review', 'page', '--task', TASK]);
  const page = pageModel(env, { taskId: TASK });
  // One command of the person: it names the change they read, records their review and goes on to the merge.
  if (!page.change) throw new Error('the demo expected the page to name the change');
  asdk(['flow', 'approve', TASK, '--change', page.change.slice(0, 12)], { key: /^(recorded:|ran wt finish:|merged into )/ });
  verdict('green', 'Merged: the change the person read, on the commit that was gated, and no other.');

  scene('What is left: the record of the task');
  asdk(['flow', 'accept', TASK, '--completed-by', 'ai'], { key: /^accepted:/ });
  const report = JSON.parse(exec(process.execPath, [ASDK, 'report', '--json'], demo).stdout);
  const [row] = report.rows;
  say('  And of the row that "asdk report" writes for it:');
  for (const [label, value] of [
    ['task', `${row.task_id} (${row.outcome})`],
    ['the change', `${row.files_changed} files, ${row.lines_changed} lines (${row.lines_code} of code, ${row.lines_test} of tests)`],
    ['gate runs', row.gate_runs],
    ['passed its first gate', row.first_pass ? 'yes' : 'no'],
    ['versions sent back', row.sent_back],
    ['a person was asked', `${row.asked_person} time${row.asked_person === 1 ? '' : 's'}`],
    ['checks recorded', row.verifications],
    ['efficiency', row.efficiency ?? 'none'],
    ['data quality', `${row.data_quality}${row.flags.length ? ` (${row.flags.join(', ')})` : ''}`],
  ]) printed(`${`${label}:`.padEnd(23)}${value}`);
  say('  The size, the versions sent back and the times a person was asked are counted by the');
  say('  kit itself. A script did the work and nobody was timed, so there is no efficiency for');
  say('  this task, and the kit says why. A real task records its sessions and its tokens too.');
  say();
  say('Three changes were stopped without a person reading a line of them.');
  say('The person was asked once, for the one commit that could be merged.');
  return { stops, merged: true, row, told, page };
}
