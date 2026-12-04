// What `asdk init` can tell about a project by looking at it.
//
// Only what is certain is taken: a script the project declares, a lock file that
// is there, a branch that exists. What cannot be told is left for the person, and
// init says so; nothing is guessed into a settings file.
//
// The first version knows Node projects (a package.json at the top). Any other
// project gets the steps that need no tool of the project, and a list of what to
// fill in.

import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { git, tryGit } from '../../core/git.mjs';

const LOCK_FILES = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['package-lock.json', 'npm'],
];
// A script of package.json by the names projects give it, first match wins.
const SCRIPTS = {
  test: ['test'],
  lint: ['lint'],
  typecheck: ['typecheck', 'type-check', 'tsc', 'check-types'],
  build: ['build'],
};
const CI_FILES = ['.github/workflows', '.gitlab-ci.yml', 'azure-pipelines.yml', 'Jenkinsfile'];

/** npm writes this into a new package.json; it is not a test command. */
const isPlaceholder = (script) => script.includes('no test specified');

/**
 * @returns {{ kind: 'node' | 'unknown', manager: string | null, lock_file: string | null,
 *             scripts: { test?: string, lint?: string, typecheck?: string, build?: string },
 *             ci: string[], branch: string | null, has_dev: boolean, note: string | null }}
 *   `scripts` maps what a gate step is for to the name of the project's script.
 */
export function detectProject(top, env) {
  const branch = tryGit(['branch', '--show-current'], { cwd: top, env });
  const found = {
    kind: 'unknown',
    manager: null,
    lock_file: null,
    scripts: {},
    // As the paths a risk rule names: a folder stands for everything in it.
    ci: CI_FILES.filter((file) => existsSync(path.join(top, file))).map((file) => (statSync(path.join(top, file)).isDirectory() ? `${file}/**` : file)),
    branch: branch.ok && branch.stdout.trim() !== '' ? branch.stdout.trim() : null,
    has_dev: tryGit(['rev-parse', '--verify', '-q', 'refs/heads/dev'], { cwd: top, env }).ok,
    note: null,
  };
  const manifest = path.join(top, 'package.json');
  if (!existsSync(manifest)) return found;
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(manifest, 'utf8'));
  } catch (err) {
    return { ...found, note: `package.json could not be read (${err.message}), so no script was taken from it` };
  }
  found.kind = 'node';
  const lock = LOCK_FILES.find(([file]) => existsSync(path.join(top, file)));
  found.manager = lock ? lock[1] : 'npm';
  found.lock_file = lock ? lock[0] : null;
  const declared = pkg !== null && typeof pkg === 'object' && pkg.scripts !== null && typeof pkg.scripts === 'object' ? pkg.scripts : {};
  for (const [purpose, names] of Object.entries(SCRIPTS)) {
    const name = names.find((n) => typeof declared[n] === 'string' && declared[n].trim() !== '' && !isPlaceholder(declared[n]));
    if (name) found.scripts[purpose] = name;
  }
  return found;
}

/** Files of the project that git has or would take (not the ignored ones), as paths with forward slashes. */
export function projectFiles(top, env) {
  return git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: top, env }).split(String.fromCharCode(0)).filter(Boolean);
}
