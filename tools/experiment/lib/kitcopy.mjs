// A copy of the kit for the runs of an experiment, without the experiment.
//
// A run needs the kit twice: the `asdk` command on the agent's PATH, and the
// hooks in the demo project's settings. Both name the kit by its path, and an
// agent reads them: in E2, 20 of 48 runs went from there into the kit's own
// folder to read how the verifier works. The same folder holds every task's
// hidden tests and reference solution (tools/experiment). No run saw them, and
// nothing kept a run from it.
//
// So the runs get a copy in the experiment's folder that holds only what `asdk`
// needs: the kit's own parts, without their tests and without `tools`, `test`,
// `docs` and `examples`. The command and the hooks name the copy. An agent may
// still read how the kit works; that is the same for every run.
//
// The copy is made again whenever it is asked for: every file is written over,
// and what does not belong is taken away, so a run starts with the kit as it is
// and not with what an earlier run may have left in the copy.

import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The kit this module is part of. */
export const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** What `asdk` is made of. Nothing in these folders imports from outside them. */
export const KIT_PARTS = ['bin', 'core', 'collector', 'governance', 'adapters', 'orchestration', 'package.json', 'LICENSE'];
const LEFT_OUT = new Set(['test', 'node_modules']);
const STAMP = 'copy.json';

export const kitCopyDir = (dir) => path.join(dir, 'kit');
/** The `asdk` of an experiment's copy of the kit. */
export const kitCopyAsdk = (dir) => path.join(kitCopyDir(dir), 'bin', 'asdk.mjs');

function filesOf(root, rel = '', leftOut = LEFT_OUT) {
  const here = path.join(root, rel);
  const found = [];
  for (const entry of readdirSync(here, { withFileTypes: true })) {
    const next = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!leftOut.has(entry.name)) found.push(...filesOf(root, next, leftOut));
    } else if (entry.isFile()) {
      found.push(next);
    }
  }
  return found;
}

/**
 * Makes, or makes again, the copy of the kit in an experiment's folder.
 * @returns {{ dir: string, asdk: string, files: number }}
 */
export function makeKitCopy(dir, { kit = KIT } = {}) {
  const target = kitCopyDir(dir);
  const wanted = [];
  for (const part of KIT_PARTS) {
    const from = path.join(kit, part);
    if (!existsSync(from)) continue;
    if (statSync(from).isDirectory()) wanted.push(...filesOf(kit, part));
    else wanted.push(part);
  }
  mkdirSync(target, { recursive: true });
  for (const rel of wanted) {
    const to = path.join(target, ...rel.split('/'));
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(path.join(kit, ...rel.split('/')), to);
  }
  const keep = new Set([...wanted, STAMP]);
  for (const rel of filesOf(target, '', new Set())) if (!keep.has(rel)) rmSync(path.join(target, ...rel.split('/')), { force: true });
  writeFileSync(path.join(target, STAMP), `${JSON.stringify({ what: 'a copy of the kit for the runs of this experiment, without its tests and without the experiment', files: wanted.length }, null, 2)}\n`);
  return { dir: target, asdk: kitCopyAsdk(dir), files: wanted.length };
}
