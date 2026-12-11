// asdk init [--id <id>] [--integration <branch>] [--level record|gate|agents] [--no-hooks] [--dry-run] [--json]
// asdk doctor [--fix] [--json]

import { parse } from '../../core/cli.mjs';
import { runDoctor } from './doctor.mjs';
import { applyInit, LEVELS, planInit } from './init.mjs';

const INIT = `asdk init [--id <id>] [--integration <branch>] [--level ${LEVELS.join('|')}] [--no-hooks] [--dry-run] [--json]`;
const DOCTOR = 'asdk doctor [--fix] [--json]';

const KIND = { node: 'a Node project', unknown: 'not a kind of project init can read' };

export async function runInit(argv, { env, cwd, out }) {
  const { values } = parse(
    argv,
    { id: { type: 'string' }, integration: { type: 'string' }, level: { type: 'string' }, 'no-hooks': { type: 'boolean' }, 'dry-run': { type: 'boolean' }, json: { type: 'boolean' } },
    { usage: INIT },
  );
  const dry = values['dry-run'] === true;
  const plan = planInit(env, { cwd, id: values.id, integration: values.integration, level: values.level ?? 'gate', hooks: values['no-hooks'] !== true });
  const done = dry ? null : applyInit(env, plan);
  const changed = plan.actions.some((a) => a.does === 'write' || a.does === 'add');
  // The last thing to do is the same every time something was written.
  const todo = changed ? [...plan.todo, `Look at the new files, then commit them on ${plan.integration}: the gates and the rules are read from that branch.`] : plan.todo;
  if (values.json) {
    out(JSON.stringify({ dry_run: dry, id: plan.id, integration: plan.integration, level: plan.level, found: plan.found, actions: plan.actions.map(({ content, ...rest }) => rest), hooks: plan.hooks, todo }));
    return 0;
  }

  if (dry) out('nothing was written: this is what asdk init would do');
  out(`project ${plan.id}, integrating on ${plan.integration} (level: ${plan.level})`);
  const scripts = Object.entries(plan.found.scripts).map(([purpose, name]) => (purpose === name ? name : `${name} (${purpose})`));
  out(`found: ${KIND[plan.found.kind]}${plan.found.manager ? ` with ${plan.found.manager}` : ''}${scripts.length ? `; scripts: ${scripts.join(', ')}` : ''}`);

  const width = Math.max(...plan.actions.map((a) => a.file.length));
  const list = (title, does, more = () => []) => {
    const actions = plan.actions.filter((a) => a.does === does);
    if (actions.length === 0) return;
    out('');
    out(title);
    for (const a of actions) {
      out(`  ${a.file.padEnd(width)}  ${a.what}`);
      for (const line of more(a)) out(`  ${''.padEnd(width)}  ${line}`);
    }
  };
  list(dry ? 'would write' : 'written', 'write');
  list(dry ? 'would add to (every other byte stays as it is)' : 'added to (every other byte is as it was)', 'add');
  list('left as it is', 'skip', (a) => [`so: ${a.effect}`]);
  list('already as init makes it', 'keep');

  out('');
  if (plan.hooks.does === 'install') out(dry ? 'hooks: would be installed in .claude/settings.local.json of this clone' : 'hooks: installed in .claude/settings.local.json of this clone');
  else out(`hooks: ${plan.hooks.does === 'keep' ? 'already there' : 'not installed'} (${plan.hooks.why})`);

  if (todo.length) {
    out('');
    out('for you to do');
    todo.forEach((line, i) => out(`  ${i + 1}. ${line}`));
  }
  if (!dry) {
    out('');
    out('"asdk doctor" says whether the project agrees with itself.');
  }
  return 0;
}

export async function runDoctorCommand(argv, { env, cwd, out }) {
  const { values } = parse(argv, { fix: { type: 'boolean' }, json: { type: 'boolean' } }, { usage: DOCTOR });
  const { checks } = runDoctor(env, { cwd, fix: values.fix === true });
  if (values.json) out(JSON.stringify(checks));
  else for (const c of checks) out(`${c.status.padEnd(5)}${c.name}: ${c.detail}`);
  return checks.some((c) => c.status === 'fail') ? 1 : 0;
}
