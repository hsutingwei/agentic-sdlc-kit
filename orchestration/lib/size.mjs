// How large a change is, in numbers and nothing else.
//
// Counted when a change is merged, so that tasks can be told apart by size later:
// "twenty minutes of a person" says little without knowing whether three lines
// changed or three hundred. No path and no file name is kept, only counts.
//
// Lines are counted by kind of file, because they are not worth the same: a test
// that grows is not code that grows, and a lock file of ten thousand lines that
// a tool rewrote is nobody's work. Lock files and files git calls binary count as
// files and never as lines.
//
// The kinds are told by where a file is and what it is called, by rules that are
// the same for every project. A project that keeps its tests elsewhere has them
// counted as code; that is a known limit, not a setting yet.

import { git } from '../../core/git.mjs';

export const KINDS = ['code', 'test', 'docs', 'config', 'other'];

const LOCK_FILES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'cargo.lock', 'poetry.lock', 'uv.lock', 'gemfile.lock', 'composer.lock', 'go.sum']);
const TEST_FOLDERS = new Set(['test', 'tests', '__tests__', 'spec', 'specs', 'e2e']);
const DOC_EXTENSIONS = new Set(['md', 'mdx', 'rst', 'txt', 'adoc']);
const CONFIG_EXTENSIONS = new Set(['json', 'jsonc', 'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf', 'properties', 'env', 'editorconfig']);
const CONFIG_NAMES = new Set(['dockerfile', 'makefile', 'jenkinsfile', 'procfile']);
const NOT_TEXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'ico', 'svg', 'webp', 'pdf', 'zip', 'gz', 'woff', 'woff2', 'ttf', 'eot', 'mp3', 'mp4', 'map']);

/** The kind of a file, from its path with forward slashes. */
export function kindOf(file) {
  const parts = file.toLowerCase().split('/');
  const name = parts.at(-1);
  const dots = name.split('.');
  const extension = dots.length > 1 ? dots.at(-1) : '';
  if (LOCK_FILES.has(name) || NOT_TEXT.has(extension)) return 'other';
  if (DOC_EXTENSIONS.has(extension)) return 'docs';
  // a.test.mjs, a.spec.ts, a_test.go, test_a.py, and anything in a folder of tests
  const namedTest = (dots.length > 2 && ['test', 'spec'].includes(dots.at(-2))) || dots[0].endsWith('_test') || dots[0].startsWith('test_');
  if (namedTest || parts.slice(0, -1).some((folder) => TEST_FOLDERS.has(folder))) return 'test';
  if (parts[0] === 'docs' || parts[0] === 'doc') return 'docs';
  if (name.startsWith('.') || parts[0].startsWith('.') || CONFIG_EXTENSIONS.has(extension) || CONFIG_NAMES.has(name)) return 'config';
  return 'code';
}

/**
 * Sums the lines of `git diff --numstat -z` by kind.
 * @param {string} numstat as git prints it with -z: `added TAB deleted TAB path NUL`, and for a
 *   renamed file `added TAB deleted TAB NUL old NUL new NUL`
 * @returns {{ files: number, lines_added: number, lines_deleted: number } & Record<string, number>}
 *   also `files_<kind>` for every kind and `lines_<kind>` for every kind that has lines.
 */
export function sizeOf(numstat) {
  const size = { files: 0, lines_added: 0, lines_deleted: 0 };
  for (const kind of KINDS) {
    size[`files_${kind}`] = 0;
    if (kind !== 'other') size[`lines_${kind}`] = 0;
  }
  const fields = numstat.split(String.fromCharCode(0));
  for (let i = 0; i < fields.length; i++) {
    if (fields[i] === '') continue;
    const [added, deleted, named] = fields[i].split(String.fromCharCode(9));
    // A rename has its two paths in the fields that follow; the file is counted where it is now.
    const file = named === '' ? fields[(i += 2)] : named;
    if (file === undefined) break;
    const kind = kindOf(file);
    size.files++;
    size[`files_${kind}`]++;
    // git prints - for a file it takes as binary.
    if (kind === 'other' || added === '-' || deleted === '-') continue;
    const [a, d] = [Number(added), Number(deleted)];
    size.lines_added += a;
    size.lines_deleted += d;
    size[`lines_${kind}`] += a + d;
  }
  return size;
}

/** The size of what `head` changes against the merge base with `base`. */
export function changeSize(top, env, { base, head }) {
  return sizeOf(git(['diff', '--numstat', '-M', '-z', `${base}...${head}`], { cwd: top, env }));
}
