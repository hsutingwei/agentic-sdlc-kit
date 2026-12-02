import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSandbox } from '../../test/helpers/sandbox.mjs';
import { findCommand, startable } from '../command.mjs';

// The Windows rules are plain logic over file names, so they are tested on every
// system: the extensions are given in the case the files have.
function tools(t) {
  const sb = createSandbox(t, 'command');
  const dir = sb.join('工具 夾');
  mkdirSync(dir);
  for (const name of ['batch.cmd', 'old.bat', 'program.exe', 'script']) writeFileSync(path.join(dir, name), '');
  mkdirSync(path.join(dir, 'folder.cmd'));
  return { sb, dir, win: { env: { Path: dir, PATHEXT: '.exe;.bat;.cmd' }, cwd: sb.root, platform: 'win32' } };
}

test('a command is found as the system would find it', (t) => {
  const { dir, sb, win } = tools(t);
  assert.equal(findCommand('batch', win), path.join(dir, 'batch.cmd'));
  assert.equal(findCommand('program', win), path.join(dir, 'program.exe'));
  assert.equal(findCommand('old.bat', win), path.join(dir, 'old.bat'), 'a name with an extension is taken as it is');
  assert.equal(findCommand('folder', win), null, 'a folder is not a command');
  assert.equal(findCommand('nothing', win), null);
  assert.equal(findCommand('script', { env: { PATH: dir }, cwd: sb.root, platform: 'linux' }), path.join(dir, 'script'));
  assert.equal(findCommand('batch', { env: { PATH: dir }, cwd: sb.root, platform: 'linux' }), null, 'no extension is tried on POSIX');
  assert.equal(findCommand(`${path.basename(dir)}/script`, { env: {}, cwd: sb.root, platform: 'linux' }), path.join(dir, 'script'), 'a name with a folder is looked for from the working folder');
});

test('node is this Node, and on POSIX a command is started as it is named', (t) => {
  const { dir, sb } = tools(t);
  assert.deepEqual(startable('node', ['--test'], { platform: 'win32' }), { command: process.execPath, args: ['--test'], options: {} });
  assert.deepEqual(startable('batch', ['a&b'], { env: { PATH: dir }, cwd: sb.root, platform: 'linux' }), { command: 'batch', args: ['a&b'], options: {} });
});

test('on Windows a program is started by its path and a batch file through cmd.exe as one command', (t) => {
  const { dir, win } = tools(t);
  assert.deepEqual(startable('program', ['a&b', 'x y'], win), { command: path.join(dir, 'program.exe'), args: ['a&b', 'x y'], options: {} });
  assert.deepEqual(startable('nothing', ['x'], win), { command: 'nothing', args: ['x'], options: {} }, 'not found: the system says so when it is started');

  const batch = startable('batch', ['run', 'test:unit', '--', '--reporter=dot'], { ...win, env: { ...win.env, ComSpec: 'the-shell' } });
  assert.deepEqual(batch, {
    command: 'the-shell',
    args: ['/d', '/s', '/c', `""${path.join(dir, 'batch.cmd')}" run test:unit -- --reporter=dot"`],
    options: { windowsVerbatimArguments: true },
  });
  assert.equal(startable('old', [], win).command, 'cmd.exe');
});

test('a batch file is not given an argument that cmd.exe would read', (t) => {
  const { win } = tools(t);
  for (const arg of ['a&b', 'a|b', '>out', '%PATH%', 'two words', '^', '(x)', '"q"', 'test/**/*.mjs', '']) {
    const refused = startable('batch', ['ok', arg], win);
    assert.match(refused.error ?? '', /batch is a batch file on Windows/, `"${arg}" was let through`);
    assert.equal(refused.command, undefined);
  }
});
