// The copy of the kit that every run of an experiment gets, in its own folder:
// what `asdk` needs, and nothing of the experiment itself.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSandbox, runNode } from './helpers/sandbox.mjs';
import { KIT, KIT_PARTS, kitCopyAsdk, kitCopyDir, makeKitCopy } from '../tools/experiment/lib/kitcopy.mjs';

const walk = (dir, rel = '') => readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(dir, `${rel}${e.name}/`) : [`${rel}${e.name}`]));

test('the copy holds what asdk is made of, without tests and without the experiment', (t) => {
  const sb = createSandbox(t, 'kit-copy');
  const dir = sb.join('實驗 copy');
  const made = makeKitCopy(dir);
  assert.deepEqual([made.dir, made.asdk], [kitCopyDir(dir), kitCopyAsdk(dir)]);
  assert.equal(made.dir, path.join(dir, 'kit'));

  const files = walk(made.dir);
  assert.equal(files.length, made.files + 1, 'the files and a note of what the folder is');
  assert.deepEqual([...new Set(files.map((f) => f.split('/')[0]))].sort(), [...KIT_PARTS, 'copy.json'].sort());
  for (const needed of ['bin/asdk.mjs', 'governance/verify/verify.mjs', 'governance/profiles/profiles.json', 'core/schemas/agent-report.schema.json', 'package.json']) {
    assert.ok(files.includes(needed), `${needed} is in the copy`);
  }
  // Nothing of the experiment, no test, and no folder of the kit that asdk does not need.
  assert.deepEqual(files.filter((f) => /(^|\/)(test|tools|docs|examples|skill-regression|hidden|solution)\//.test(f)), []);
  assert.equal(existsSync(path.join(KIT, 'tools', 'experiment', 'suites')), true, 'the kit itself holds the tasks');
  for (const f of files.filter((name) => name.endsWith('.mjs'))) {
    assert.equal(readFileSync(path.join(made.dir, f), 'utf8'), readFileSync(path.join(KIT, f), 'utf8'), `${f} is the kit's`);
  }

  // The copy's asdk runs by itself: nothing it imports was left behind.
  const r = runNode(made.asdk, ['project', 'list'], { env: sb.env });
  assert.equal(r.status, 0, r.stderr);
  const unknown = runNode(made.asdk, ['no-such-command'], { env: sb.env });
  assert.deepEqual([unknown.status, unknown.stderr.includes(KIT)], [2, false]);
});

test('the copy is made again every time: a changed file is restored, a file that does not belong is removed', (t) => {
  const sb = createSandbox(t, 'kit-copy-again');
  const dir = sb.join('實驗 copy');
  const first = makeKitCopy(dir);
  const verifier = path.join(first.dir, 'governance', 'verify', 'verify.mjs');
  const original = readFileSync(verifier, 'utf8');
  writeFileSync(verifier, `${original}\n// changed by a run\n`);
  const left = path.join(first.dir, 'governance', 'test', 'left behind.mjs');
  mkdirSync(path.dirname(left), { recursive: true });
  writeFileSync(left, '// a run wrote this\n');
  writeFileSync(path.join(first.dir, 'notes.md'), 'a run wrote this\n');

  const again = makeKitCopy(dir);
  assert.equal(again.files, first.files);
  assert.equal(readFileSync(verifier, 'utf8'), original);
  assert.deepEqual([existsSync(left), existsSync(path.join(first.dir, 'notes.md'))], [false, false]);
});
