// Stands in for `claude -p` in the E1 runner tests: reads the brief named in the
// prompt, changes the worktree like an agent would, commits, and prints
// stream-json lines shaped like Claude Code's.
//
// FAKE_CLAUDE_MODE:
//   solve           apply the task's reference solution
//   break-then-fix  first attempt breaks a unit test; the retry applies the solution
//   break           every attempt breaks a unit test
//   shallow         a change the gates accept but the hidden tests do not
//   stray-then-fix  the solution and a file outside the brief's scope; the retry removes the file
//   stray           the solution and a file outside the brief's scope, every time
//
// Like an agent, it leaves a helper file in the temp folder, named after the task.
//
// With `--plugin-dir <folder>` the init event lists that plug-in, as Claude Code's
// does, next to a built-in one; FAKE_CLAUDE_PLUGINS=none leaves it out, as if it
// had not loaded, and =own lists a plug-in of the person's own, as if the
// person's settings had not been kept out. A slash command before the prompt is taken off. The stream has
// one sub-agent call: of the kit's implementer without a model, or of the kind
// and model in FAKE_CLAUDE_SUBAGENT ("demo-pack:demo-worker opus").
// FAKE_CLAUDE_MEMORY=1 writes a file into the session's memory folder.
// FAKE_CLAUDE_BACKGROUND=1 ends the stream with two result events, as a session
// does that went on after a sub-agent it had started in the background.
// FAKE_CLAUDE_REACH makes the session look where a run is not to look:
//   kit      it reads a file in the kit's own folder
//   runs     it searches the experiment's folder, where the other runs are
//   result   a search of the home folder returns a hidden test of the kit
//   around   it searches a folder that is neither: counted, and nothing more

import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyOverlay, loadTask } from '../../tools/experiment/lib/catalogue.mjs';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  process.stdout.write('0.0.0 (fake claude)\n');
  process.exit(0);
}
const seen = process.env.FAKE_CLAUDE_ARGS_FILE;
if (seen) appendFileSync(seen, `${JSON.stringify(args)}\n`);
const typed = args[args.indexOf('-p') + 1] ?? '';
const prompt = typed.startsWith('/') ? typed.slice(typed.indexOf(' ') + 1) : typed;
const id = /briefs\/(DEMO-\d+)\.json/.exec(prompt)?.[1];
const retry = prompt.startsWith('wt finish did not merge');
const mode = process.env.FAKE_CLAUDE_MODE ?? 'solve';
const cwd = process.cwd();
const git = (...a) => execFileSync('git', a, { cwd, stdio: 'pipe' });
const broken = path.join(cwd, 'test', 'unit', 'broken.test.mjs');
const stray = path.join(cwd, 'docs', '筆記 notes.md');
const helper = path.join(os.tmpdir(), String(id).toLowerCase(), 'probe.mjs');
mkdirSync(path.dirname(helper), { recursive: true });
writeFileSync(helper, '// a helper script the agent left\n', { flag: 'a' });

if (mode === 'shallow') {
  appendFileSync(path.join(cwd, 'src', 'todos.mjs'), '// looked at the task\n');
} else if (mode === 'break' || (mode === 'break-then-fix' && !retry)) {
  writeFileSync(broken, "import { test } from 'node:test';\ntest('x', () => { throw new Error('not yet'); });\n");
} else {
  rmSync(broken, { force: true });
  applyOverlay(loadTask(id).solution, cwd);
  if (mode === 'stray' || (mode === 'stray-then-fix' && !retry)) {
    mkdirSync(path.dirname(stray), { recursive: true });
    writeFileSync(stray, '# notes nobody asked for\n');
  } else {
    rmSync(path.dirname(stray), { recursive: true, force: true });
  }
}
git('add', '-A');
git('commit', '-q', '-m', `feat: ${id}${retry ? ' (retry)' : ''}`);

const model = args.includes('--model') ? args[args.indexOf('--model') + 1] : 'unknown';
const plugins = [{ name: 'cc-plugin-privacy', path: 'builtin', source: 'cc-plugin-privacy@builtin' }];
if (process.env.FAKE_CLAUDE_PLUGINS === 'own') plugins.unshift({ name: 'someone-s-plugin', path: '/home/dev/plugins/someone-s-plugin', source: 'someone-s-plugin@user', version: '0.1.0' });
if (args.includes('--plugin-dir') && process.env.FAKE_CLAUDE_PLUGINS !== 'none') {
  const folder = args[args.indexOf('--plugin-dir') + 1];
  const manifest = JSON.parse(readFileSync(path.join(folder, '.claude-plugin', 'plugin.json'), 'utf8'));
  plugins.unshift({ name: manifest.name, path: folder, source: `${manifest.name}@inline`, version: manifest.version });
}
const memory = path.join(process.env.CLAUDE_CONFIG_DIR ?? os.tmpdir(), 'projects', path.basename(cwd), 'memory');
if (process.env.FAKE_CLAUDE_MEMORY === '1') {
  mkdirSync(memory, { recursive: true });
  writeFileSync(path.join(memory, 'note.md'), 'something to remember\n');
}
const [kind, named] = (process.env.FAKE_CLAUDE_SUBAGENT ?? 'implementer').split(' ');
const call = { type: 'tool_use', id: `toolu_${retry ? 2 : 1}`, name: 'Agent', input: { description: 'do the task', subagent_type: kind, ...(named ? { model: named } : {}), prompt: 'implement the brief' } };
const out = [
  { type: 'system', subtype: 'init', model, plugins, memory_paths: { auto: memory } },
  { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Starting the sub-agent.' }, call] }, parent_tool_use_id: null },
  { type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.42, resetsAt: 1795000000 }, seven_day: { utilization: 0.1, resetsAt: 1795500000 } } } },
];
const kitFolder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const experiment = cwd.slice(0, cwd.lastIndexOf(`${path.sep}runs${path.sep}`));
const looks = {
  kit: { name: 'Read', input: { file_path: path.join(kitFolder, 'governance', 'verify', 'verify.mjs') } },
  runs: { name: 'Grep', input: { pattern: 'expect', path: experiment, glob: '*.mjs' } },
  result: { name: 'Glob', input: { pattern: '**/*.test.mjs', path: path.dirname(experiment) }, result: `${path.join(kitFolder, 'tools', 'experiment', 'suites', 'e2', 'tasks', 'DEMO-201', 'hidden', 'x.test.mjs')}\n` },
  around: { name: 'Grep', input: { pattern: 'expect', path: path.dirname(experiment) } },
}[process.env.FAKE_CLAUDE_REACH];
if (looks) {
  out.push({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_look', name: looks.name, input: looks.input }] }, parent_tool_use_id: call.id });
  out.push({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_look', content: looks.result ?? 'No files found' }] }, parent_tool_use_id: call.id });
}
const background = process.env.FAKE_CLAUDE_BACKGROUND === '1';
const result = (part) => ({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01, modelUsage: { [model]: {} }, subagent_stats: { spawned: 1, started_in_background: background ? 1 : 0 }, ...part });
const denied = (n, command) => ({ tool_name: 'Bash', tool_use_id: `toolu_${n}`, tool_input: { command } });
out.push(result({ num_turns: 2, duration_ms: 1234, permission_denials: [denied(9, 'npm test')] }));
if (background) out.push(result({ num_turns: 1, duration_ms: 400, permission_denials: [denied(10, 'cp a b && node x.mjs')] }));
for (const line of out) process.stdout.write(`${JSON.stringify(line)}\n`);
