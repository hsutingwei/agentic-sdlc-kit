// What a change is, whichever commit carries it.
//
// `wt finish` rebases a branch before it gates it. A change that waits while other
// tasks are merged is therefore another commit at every try, and still the change it
// was. What is counted per version of a change (how often it was sent back, how often
// a person was asked) cannot be counted per commit: one version would count twice.
//
// The id is a hash of the diff against the integration branch, without what a rebase
// alters and the change does not: the blob ids, where in a file a hunk is, and how
// alike git finds a renamed file and the file it was (a share of the whole file, which
// another task's lines in that file alter). That a file was renamed, from what and to
// what, stays in it. The lines of the change and the lines around them are in it, so two commits have one id
// when they add and delete the same lines in the same surroundings. A file that the
// integration branch changed elsewhere does not alter it; a line changed right next to
// the change does, and so does any edit of the change itself. Binary files are in it
// with their content.
//
// It is made here and not by `git patch-id`, so that it does not depend on how a
// version of git treats binary files and file modes.

import { createHash } from 'node:crypto';
import { tryGit } from '../../core/git.mjs';

const LF = String.fromCharCode(10);

/** The id of a diff as `git diff` prints it. */
export function idOfDiff(diff) {
  const hash = createHash('sha256');
  for (const line of diff.split(LF)) {
    // Lines of a file's content start with a space, a plus or a minus, and a binary
    // patch has no space in a line: neither is taken for one of these.
    if (line.startsWith('index ') || line.startsWith('similarity index ') || line.startsWith('dissimilarity index ')) continue;
    hash.update(line.startsWith('@@ ') ? '@@' : line);
    hash.update(LF);
  }
  return hash.digest('hex').slice(0, 40);
}

/**
 * The id of the change `head` makes against `base`, or null when it cannot be told.
 * Nothing waits for it: a caller records what it has without it.
 */
export function changeId(cwd, env, { base, head }) {
  try {
    const r = tryGit(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--binary', '--full-index', '--unified=3', '-M', `${base}...${head}`], { cwd, env });
    return r.ok ? idOfDiff(r.stdout) : null;
  } catch {
    return null;
  }
}
