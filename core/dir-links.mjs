// Directory links in a checkout that git is about to remove.
//
// To remove a folder git goes into everything in it that is a folder, and on
// Windows a directory link (a junction) is one to git: `git worktree remove` then
// empties what the link points at, which is not the worktree's to lose. Seen with
// Git for Windows 2.41 and a link in an ignored node_modules: git ended with 0,
// said nothing, and the folder the link led to, outside the worktree, was empty.
//
// So the links are taken out first. Removing a link leaves what it points at
// alone. Only what git does not track is looked at: a link git tracks is a file
// to git, and git removes it as one.

import { lstatSync, readdirSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { tryGit } from './git.mjs';

const NUL = String.fromCharCode(0);

/** Removes the link itself, whichever way the platform wants a link to a folder removed. */
function removeLink(file) {
  try {
    unlinkSync(file);
  } catch {
    rmdirSync(file);
  }
}

/** A link that does not lead to a plain file: to a folder, or to nothing. */
function leadsToFolder(file) {
  try {
    return !statSync(file).isFile();
  } catch {
    return true;
  }
}

/**
 * Takes the directory links out of what git does not track in a checkout, without
 * following any of them.
 *
 * @param {string} top the checkout
 * @param {{ unlink?: (file: string) => void }} [how] a test puts a removal that fails in its place
 * @returns {{ ok: boolean, removed: number, detail?: string }} `ok` is false when git
 *   must not be asked to remove the folder: a link is still in it, or it is not known
 *   whether one is. `detail` completes "it has ...".
 */
export function dropDirLinks(top, env, { unlink = removeLink } = {}) {
  const listed = [];
  // what is not tracked and not ignored, then what is ignored; a folder of either is one entry
  for (const which of [[], ['--ignored']]) {
    const r = tryGit(['ls-files', '-z', '--others', ...which, '--exclude-standard', '--directory'], { cwd: top, env });
    if (!r.ok) return { ok: false, removed: 0, detail: 'content git does not track and cannot list' };
    listed.push(...r.stdout.split(NUL).filter((entry) => entry !== ''));
  }

  let removed = 0;
  let left = 0;
  let unread = 0;
  const drop = (file) => {
    if (!leadsToFolder(file)) return;
    try {
      unlink(file);
      removed++;
    } catch {
      left++;
    }
  };
  const visit = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      unread++;
      return;
    }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) drop(file);
      else if (entry.isDirectory()) visit(file);
    }
  };
  for (const entry of listed) {
    const file = path.join(top, ...entry.split('/').filter((part) => part !== ''));
    let stats;
    try {
      stats = lstatSync(file);
    } catch {
      continue; // gone since git listed it
    }
    if (stats.isSymbolicLink()) drop(file);
    else if (stats.isDirectory()) visit(file);
  }

  if (left > 0) return { ok: false, removed, detail: `${left} directory link(s) that could not be taken out` };
  if (unread > 0) return { ok: false, removed, detail: `${unread} folder(s) that could not be read` };
  return { ok: true, removed };
}
