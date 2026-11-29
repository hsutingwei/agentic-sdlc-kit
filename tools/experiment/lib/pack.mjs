// An external skill pack in an experiment.
//
// A pack is a Claude Code plug-in in a folder outside this repository. It is
// never installed: Claude Code loads it for one run from that folder
// (`--plugin-dir`), and the person's own settings stay as they are. The kit's
// code names no pack. The person describes the one to compare with in a file,
// the descriptor, next to the pack:
//
//   {
//     "schema_version": 1,
//     "name": "demo-pack",              as the pack's own manifest says
//     "version": "1.2.0",               as the pack's own manifest says
//     "source": "https://example.invalid/demo/packs",
//     "commit": "<40 hex digits>",      of the checkout the pack is in, or null
//     "license": "MIT",
//     "path": "demo-pack",              the plug-in's folder, from the descriptor's folder
//     "entry_command": "/demo-pack:start",   put before the prompt of a run, or null
//     "hooks": false,
//     "mcp_servers": false,
//     "config_files": ["rules/demo-pack-models.md"],
//     "home_files": [".demo-editor/rules/demo-pack-models.md"]
//   }
//
// `config_files` are files in the person's Claude Code folder that would change
// what the pack does (its set-up writes them). `home_files` are such files
// elsewhere in the person's home folder, named from that folder: a pack written
// for another tool first may name that tool's file in its skills, and a session
// can read it. The field may be left out. The kit only looks whether these
// files exist; runs are not started while one does.
//
// A pack with hooks or MCP servers is refused: none was tried, and both run
// code of the pack's own in every session.

import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { tryGit } from '../../../core/git.mjs';
import { claudeConfigDir } from '../../../adapters/claude-code/paths.mjs';
import { homeDir } from '../../../collector/lib/paths.mjs';

const LF = String.fromCharCode(10);
const BACKSLASH = String.fromCharCode(92);
const TEXT = ['name', 'version', 'source', 'license', 'path'];
const isHex40 = (v) => typeof v === 'string' && v.length === 40 && [...v].every((c) => '0123456789abcdef'.includes(c));
// A list of paths that stay inside the folder they are named from.
const staysInside = (f) => typeof f === 'string' && f !== '' && !path.isAbsolute(f) && !f.split(BACKSLASH).join('/').split('/').includes('..');
const isInsideList = (v) => Array.isArray(v) && v.every(staysInside);

/** Reads and checks a descriptor; `dir` is the plug-in's folder, absolute. */
export function loadPack(file) {
  const where = path.resolve(file);
  if (!existsSync(where)) throw new Error(`no pack descriptor at ${where}`);
  let d;
  try {
    d = JSON.parse(readFileSync(where, 'utf8'));
  } catch (err) {
    throw new Error(`${where} is not JSON: ${err.message}`);
  }
  const wrong = [];
  if (d === null || typeof d !== 'object' || Array.isArray(d)) throw new Error(`${where} must hold one object`);
  if (d.schema_version !== 1) wrong.push('schema_version must be 1');
  for (const k of TEXT) if (typeof d[k] !== 'string' || d[k].trim() === '') wrong.push(`${k} must be text`);
  if (d.commit !== null && !isHex40(d.commit)) wrong.push('commit must be 40 hex digits, or null when the pack is not in a git checkout');
  if (d.entry_command !== null && !(typeof d.entry_command === 'string' && d.entry_command.startsWith('/') && !d.entry_command.includes(' ') && !d.entry_command.includes(LF))) {
    wrong.push('entry_command must be one slash command, or null');
  }
  for (const k of ['hooks', 'mcp_servers']) if (typeof d[k] !== 'boolean') wrong.push(`${k} must be true or false`);
  const files = d.config_files;
  const homeFiles = d.home_files ?? [];
  if (!isInsideList(files)) wrong.push("config_files must be a list of paths inside the person's Claude Code folder");
  if (!isInsideList(homeFiles)) wrong.push("home_files must be a list of paths inside the person's home folder");
  if (wrong.length) throw new Error(`${where}: ${wrong.join('; ')}`);
  return {
    name: d.name,
    version: d.version,
    source: d.source,
    commit: d.commit,
    license: d.license,
    entry_command: d.entry_command,
    hooks: d.hooks,
    mcp_servers: d.mcp_servers,
    config_files: files,
    home_files: homeFiles,
    dir: path.resolve(path.dirname(where), d.path),
  };
}

function manifestOf(dir) {
  for (const file of [path.join(dir, '.claude-plugin', 'plugin.json'), path.join(dir, 'plugin.json')]) {
    if (!existsSync(file)) continue;
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch (err) {
      throw new Error(`${file} is not JSON: ${err.message}`);
    }
  }
  return null;
}

/** What the folder holds, read from it: the manifest, hooks, MCP servers, the checkout. */
export function inspectPack(dir, env = process.env) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`no pack folder at ${dir}`);
  const manifest = manifestOf(dir);
  if (!manifest) throw new Error(`${dir} has no plug-in manifest (.claude-plugin/plugin.json)`);
  const has = (...parts) => existsSync(path.join(dir, ...parts));
  const head = tryGit(['rev-parse', '--verify', '-q', 'HEAD'], { cwd: dir, env });
  const status = head.ok ? tryGit(['status', '--porcelain', '--untracked-files=all', '--', '.'], { cwd: dir, env }) : null;
  return {
    name: manifest.name ?? null,
    version: manifest.version ?? null,
    hooks: has('hooks') || manifest.hooks !== undefined,
    mcp_servers: has('.mcp.json') || manifest.mcpServers !== undefined,
    commit: head.ok ? head.stdout.trim() : null,
    dirty: status?.ok ? status.stdout.trim() !== '' : null,
  };
}

/** Throws unless the folder is the pack its descriptor describes, and one a run can use. */
export function checkPack(pack, env = process.env) {
  const found = inspectPack(pack.dir, env);
  const wrong = [];
  if (found.name !== pack.name) wrong.push(`its manifest names "${found.name}", the descriptor "${pack.name}"`);
  if (found.version !== pack.version) wrong.push(`its manifest has version ${found.version}, the descriptor ${pack.version}`);
  if (found.hooks !== pack.hooks) wrong.push(`hooks: ${found.hooks ? 'found' : 'none found'}, the descriptor says ${pack.hooks}`);
  if (found.mcp_servers !== pack.mcp_servers) wrong.push(`MCP servers: ${found.mcp_servers ? 'found' : 'none found'}, the descriptor says ${pack.mcp_servers}`);
  if (found.hooks || found.mcp_servers) wrong.push('a pack with hooks or MCP servers is not supported: none was tried');
  if (pack.commit !== null) {
    if (found.commit !== pack.commit) wrong.push(`its checkout is at ${found.commit ?? 'no commit'}, the descriptor says ${pack.commit}`);
    else if (found.dirty) wrong.push('its folder has changes that are not in that commit');
  }
  if (wrong.length) throw new Error(`the pack in ${pack.dir} cannot be used: ${wrong.join('; ')}`);
  return found;
}

/**
 * The descriptor's files that exist: `config_files` in the person's Claude Code
 * folder, `home_files` in their home folder. Looks whether they exist and reads
 * nothing.
 */
export function configFilesPresent(pack, env = process.env) {
  const named = [
    ...pack.config_files.map((f) => path.join(claudeConfigDir(env), f)),
    ...(pack.home_files ?? []).map((f) => path.join(homeDir(env), f)),
  ];
  return named.filter((f) => existsSync(f));
}

/** What a run of the pack's arm adds to the command line and to the prompt. */
export const packArgs = (pack) => ['--plugin-dir', pack.dir];
export const packPrompt = (pack, prompt) => (pack.entry_command ? `${pack.entry_command} ${prompt}` : prompt);

/**
 * The plug-ins a session started with, from the init event of its stream, without
 * the ones Claude Code has built in. Null when the stream has no init event.
 * @returns {Array<{ name: string, version: string | null }> | null}
 */
export function loadedPlugins(stream) {
  for (const line of stream.split(LF)) {
    if (!line.includes('"init"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.type !== 'system' || o.subtype !== 'init') continue;
    return (o.plugins ?? []).filter((p) => p.path !== 'builtin').map((p) => ({ name: p.name, version: p.version ?? null }));
  }
  return null;
}

/** Whether the session started with this pack, at the descriptor's version. */
export const packLoaded = (pack, plugins) => (plugins ?? []).some((p) => p.name === pack.name && p.version === pack.version);

/** What may be published about a pack: no path of the person's machine. */
export const publicPack = (pack) => ({ name: pack.name, version: pack.version, source: pack.source, commit: pack.commit, license: pack.license });
