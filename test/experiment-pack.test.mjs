// A skill pack's descriptor and the checks on its folder, with a fictional pack
// made in the sandbox. Nothing is installed and nothing is fetched.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSandbox } from './helpers/sandbox.mjs';
import { makePack } from './helpers/pack.mjs';
import { checkPack, configFilesPresent, inspectPack, loadedPlugins, loadPack, packArgs, packLoaded, packPrompt, publicPack } from '../tools/experiment/lib/pack.mjs';

test('a descriptor names the pack and its folder; the folder is read to see that it is that pack', (t) => {
  const sb = createSandbox(t, 'pack-load');
  const made = makePack(sb, { checkout: true });
  const pack = loadPack(made.file);
  assert.deepEqual([pack.name, pack.version, pack.dir, pack.entry_command], ['demo-pack', '1.2.0', made.dir, '/demo-pack:start']);
  assert.match(pack.commit, /^[0-9a-f]{40}$/);
  assert.deepEqual(inspectPack(pack.dir, sb.env), { name: 'demo-pack', version: '1.2.0', hooks: false, mcp_servers: false, commit: pack.commit, dirty: false });
  assert.equal(checkPack(pack, sb.env).commit, pack.commit);

  // What a run of the pack's arm adds, and what may be published.
  assert.deepEqual(packArgs(pack), ['--plugin-dir', made.dir]);
  assert.equal(packPrompt(pack, 'Use the implementer sub-agent.'), '/demo-pack:start Use the implementer sub-agent.');
  assert.equal(packPrompt({ ...pack, entry_command: null }, 'Do it.'), 'Do it.');
  assert.deepEqual(publicPack(pack), { name: 'demo-pack', version: '1.2.0', source: 'https://example.invalid/demo/packs', commit: pack.commit, license: 'MIT' });
  assert.doesNotMatch(JSON.stringify(publicPack(pack)), /技能包/);

  // A file changed after the pinned commit, then a commit the descriptor does not name.
  writeFileSync(path.join(made.dir, 'skills', 'start', 'SKILL.md'), 'changed');
  assert.throws(() => checkPack(pack, sb.env), /cannot be used: its folder has changes that are not in that commit/);
  assert.throws(() => checkPack({ ...pack, commit: 'a'.repeat(40) }, sb.env), /its checkout is at [0-9a-f]{40}, the descriptor says a{40}/);
});

test('a pack that is not what its descriptor says, or has hooks or MCP servers, is refused', (t) => {
  const sb = createSandbox(t, 'pack-check');
  const made = makePack(sb);
  const pack = loadPack(made.file);
  assert.equal(pack.commit, null);
  assert.deepEqual([inspectPack(pack.dir, sb.env).commit, inspectPack(pack.dir, sb.env).dirty], [null, null], 'not in a git checkout');
  checkPack(pack, sb.env);

  assert.throws(() => checkPack({ ...pack, version: '1.3.0' }, sb.env), /its manifest has version 1\.2\.0, the descriptor 1\.3\.0/);
  assert.throws(() => checkPack({ ...pack, name: 'other' }, sb.env), /its manifest names "demo-pack", the descriptor "other"/);
  assert.throws(() => checkPack({ ...pack, commit: 'b'.repeat(40) }, sb.env), /its checkout is at no commit/);
  assert.throws(() => checkPack({ ...pack, dir: sb.join('沒有') }, sb.env), /no pack folder at/);

  mkdirSync(path.join(made.dir, 'hooks'));
  assert.throws(() => checkPack(pack, sb.env), /hooks: found, the descriptor says false; a pack with hooks or MCP servers is not supported/);
  assert.throws(() => checkPack({ ...pack, hooks: true }, sb.env), /cannot be used: a pack with hooks or MCP servers is not supported/);
  writeFileSync(path.join(made.dir, '.mcp.json'), '{}');
  assert.throws(() => checkPack({ ...pack, hooks: true }, sb.env), /MCP servers: found, the descriptor says false/);

  const empty = sb.join('空的 pack');
  mkdirSync(empty);
  assert.throws(() => inspectPack(empty, sb.env), /has no plug-in manifest/);
});

test('a descriptor with a wrong field is refused with every fault named', (t) => {
  const sb = createSandbox(t, 'pack-descriptor');
  const bad = (descriptor) => () => loadPack(makePack(sb, { descriptor }).file);
  assert.throws(bad({ schema_version: 2, version: '', commit: 'abc', hooks: 'no' }), /schema_version must be 1; version must be text; commit must be 40 hex digits, or null .*; hooks must be true or false/);
  assert.throws(bad({ entry_command: 'demo-pack:start' }), /entry_command must be one slash command, or null/);
  assert.throws(bad({ entry_command: '/demo-pack:start now' }), /entry_command must be one slash command/);
  assert.throws(bad({ config_files: ['../settings.json'] }), /config_files must be a list of paths inside the person's Claude Code folder/);
  assert.throws(bad({ config_files: [path.resolve(sb.home, 'x')] }), /config_files must be a list/);
  assert.throws(bad({ home_files: ['.demo-editor/../../x'] }), /home_files must be a list of paths inside the person's home folder/);
  assert.throws(bad({ home_files: '.demo-editor/rules/x.md' }), /home_files must be a list/);
  assert.throws(bad({ home_files: [path.resolve(sb.home, 'x')] }), /home_files must be a list/);
  assert.throws(() => loadPack(sb.join('沒有.json')), /no pack descriptor at/);
  const notJson = sb.join('壞的.json');
  writeFileSync(notJson, 'not json');
  assert.throws(() => loadPack(notJson), /is not JSON/);
  assert.equal(loadPack(makePack(sb, { descriptor: { entry_command: null, config_files: [] } }).file).entry_command, null);
  // A descriptor may leave home_files out: the pack names no file outside the Claude Code folder.
  assert.deepEqual(loadPack(makePack(sb, { descriptor: { home_files: undefined } }).file).home_files, []);
});

test("the pack's config files are looked for in the Claude Code folder and the home folder of the environment, and only looked for", (t) => {
  const sb = createSandbox(t, 'pack-config');
  const pack = loadPack(makePack(sb).file);
  assert.deepEqual([pack.config_files, pack.home_files], [['rules/demo-pack-models.md'], ['.demo-editor/rules/demo-pack-models.md']]);
  assert.deepEqual(configFilesPresent(pack, sb.env), []);
  const file = path.join(sb.home, '.claude', 'rules', 'demo-pack-models.md');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, 'worker: a model');
  assert.deepEqual(configFilesPresent(pack, sb.env), [file]);
  // The file a pack written for another tool names, in that tool's folder of the home folder.
  const other = path.join(sb.home, '.demo-editor', 'rules', 'demo-pack-models.md');
  mkdirSync(path.dirname(other), { recursive: true });
  writeFileSync(other, 'worker: another model');
  assert.deepEqual(configFilesPresent(pack, sb.env), [file, other]);
  // With the Claude Code folder somewhere else, the home folder is still the home folder.
  const moved = { ...sb.env, CLAUDE_CONFIG_DIR: sb.join('設定 config') };
  assert.deepEqual(configFilesPresent(pack, moved), [other]);
  assert.deepEqual(configFilesPresent({ ...pack, home_files: undefined }, moved), []);
});

test('the init event of a stream says which plug-ins a session started with', () => {
  const lines = (...objects) => objects.map((o) => `${JSON.stringify(o)}\n`).join('');
  const init = (plugins) => lines({ type: 'system', subtype: 'init', plugins }, { type: 'result' });
  const pack = { name: 'demo-pack', version: '1.2.0' };
  const found = loadedPlugins(init([{ name: 'demo-pack', path: '/somewhere/demo-pack', source: 'demo-pack@inline', version: '1.2.0' }, { name: 'cc-plugin-privacy', path: 'builtin', source: 'cc-plugin-privacy@builtin' }]));
  assert.deepEqual(found, [{ name: 'demo-pack', version: '1.2.0' }], 'built-in plug-ins are not counted');
  assert.equal(packLoaded(pack, found), true);
  assert.equal(packLoaded({ ...pack, version: '1.3.0' }, found), false, 'another version is not this pack');
  assert.deepEqual(loadedPlugins(init([{ name: 'cc-plugin-privacy', path: 'builtin' }])), []);
  assert.deepEqual(loadedPlugins(init(undefined)), []);
  assert.equal(loadedPlugins(lines({ type: 'result' })), null);
  assert.equal(packLoaded(pack, null), false);
});
