// A fictional skill pack for the experiment tests: a Claude Code plug-in folder
// with one skill and one agent, and the descriptor a person would write for it.
// Everything is made inside the sandbox.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git } from './sandbox.mjs';

export const DEMO_PACK = { name: 'demo-pack', version: '1.2.0' };

/**
 * @param {object} sandbox
 * @param {object} [options]
 * @param {boolean} [options.checkout] make the pack's parent folder a git checkout and pin its commit
 * @param {object} [options.descriptor] fields that replace the descriptor's
 * @returns {{ file: string, dir: string, root: string, descriptor: object }}
 */
export function makePack(sandbox, { checkout = false, descriptor = {} } = {}) {
  const root = sandbox.join('技能包 packs');
  const dir = path.join(root, 'demo-pack');
  mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true });
  mkdirSync(path.join(dir, 'skills', 'start'), { recursive: true });
  mkdirSync(path.join(dir, 'agents'), { recursive: true });
  writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), `${JSON.stringify({ ...DEMO_PACK, description: 'a fictional pack for tests', license: 'MIT' }, null, 2)}\n`);
  writeFileSync(path.join(dir, 'skills', 'start', 'SKILL.md'), ['---', 'name: start', 'description: The entry skill of the fictional pack.', 'disable-model-invocation: true', '---', '', 'Restate the goal, then do the task.', ''].join('\n'));
  writeFileSync(path.join(dir, 'agents', 'demo-worker.md'), ['---', 'name: demo-worker', 'description: The worker of the fictional pack.', '---', '', 'Do the work you are given.', ''].join('\n'));
  let commit = null;
  if (checkout) {
    git(sandbox, root, 'init', '-q');
    git(sandbox, root, 'add', '.');
    git(sandbox, root, 'commit', '-q', '-m', 'chore: demo-pack 1.2.0');
    commit = git(sandbox, root, 'rev-parse', 'HEAD').trim();
  }
  const full = {
    schema_version: 1,
    ...DEMO_PACK,
    source: 'https://example.invalid/demo/packs',
    commit,
    license: 'MIT',
    path: 'demo-pack',
    entry_command: '/demo-pack:start',
    hooks: false,
    mcp_servers: false,
    config_files: ['rules/demo-pack-models.md'],
    home_files: ['.demo-editor/rules/demo-pack-models.md'],
    ...descriptor,
  };
  const file = path.join(root, 'demo-pack.json');
  writeFileSync(file, `${JSON.stringify(full, null, 2)}\n`);
  return { file, dir, root, descriptor: full };
}
