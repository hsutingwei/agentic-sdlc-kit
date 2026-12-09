import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSandbox, makeRepo } from '../../test/helpers/sandbox.mjs';
import { dropDirLinks } from '../dir-links.mjs';

// A junction on Windows and a symbolic link elsewhere: what a linking package manager
// or `npm link` leaves in node_modules. Neither needs a right an ordinary user lacks.
function link(target, at) {
  mkdirSync(path.dirname(at), { recursive: true });
  symlinkSync(target, at, 'junction');
}

const isThere = (file) => {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
};

function checkout(t, label) {
  const sb = createSandbox(t, label);
  const top = makeRepo(sb, sb.join('專案 夾'), { '.gitignore': 'node_modules/\n', 'src/a.mjs': 'export const a = 1;\n' });
  const outside = path.join(sb.root, '外面 的', 'pkg');
  mkdirSync(outside, { recursive: true });
  writeFileSync(path.join(outside, 'index.js'), 'kept');
  return { sb, top, outside };
}

test('directory links in what git does not track are taken out, and what they point at stays', (t) => {
  const { sb, top, outside } = checkout(t, 'links');
  const further = path.join(sb.root, '更遠');
  mkdirSync(further);
  link(further, path.join(outside, 'inner')); // a link behind a link: not this checkout's
  const links = [
    path.join(top, 'node_modules', 'pkg'), // ignored
    path.join(top, 'node_modules', '@scope', 'deep', 'pkg'), // ignored, some folders down
    path.join(top, 'scratch', 'pkg'), // not tracked and not ignored
  ];
  for (const at of links) link(outside, at);
  writeFileSync(path.join(top, 'node_modules', 'plain.js'), '1');

  assert.deepEqual(dropDirLinks(top, sb.env), { ok: true, removed: 3 });
  assert.deepEqual(links.map(isThere), [false, false, false]);
  assert.equal(readFileSync(path.join(outside, 'index.js'), 'utf8'), 'kept', 'removing a link leaves what it points at');
  assert.equal(isThere(path.join(outside, 'inner')), true, 'no link is followed');
  assert.equal(existsSync(path.join(top, 'node_modules', 'plain.js')), true);
  assert.equal(existsSync(path.join(top, 'node_modules', '@scope', 'deep')), true, 'only links are removed');
  assert.equal(existsSync(path.join(top, 'src', 'a.mjs')), true);
  assert.deepEqual(dropDirLinks(top, sb.env), { ok: true, removed: 0 });
});

test('a checkout without anything of the kind is left as it is', (t) => {
  const { sb, top } = checkout(t, 'links-none');
  assert.deepEqual(dropDirLinks(top, sb.env), { ok: true, removed: 0 });
  mkdirSync(path.join(top, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(path.join(top, 'node_modules', 'pkg', 'index.js'), '1');
  assert.deepEqual(dropDirLinks(top, sb.env), { ok: true, removed: 0 });
  assert.equal(existsSync(path.join(top, 'node_modules', 'pkg', 'index.js')), true);
});

test('a link that cannot be taken out, or a folder git cannot list, says that git must not be asked', (t) => {
  const { sb, top, outside } = checkout(t, 'links-left');
  const at = path.join(top, 'node_modules', 'pkg');
  link(outside, at);
  const busy = () => {
    throw new Error('in use');
  };
  assert.deepEqual(dropDirLinks(top, sb.env, { unlink: busy }), { ok: false, removed: 0, detail: '1 directory link(s) that could not be taken out' });
  assert.equal(isThere(at), true);
  assert.equal(readFileSync(path.join(outside, 'index.js'), 'utf8'), 'kept');

  const plain = path.join(sb.root, '不是 repo');
  mkdirSync(plain);
  assert.deepEqual(dropDirLinks(plain, sb.env), { ok: false, removed: 0, detail: 'content git does not track and cannot list' });
});
