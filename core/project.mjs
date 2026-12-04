// What a project says about itself, in its repository: .asdk/project.json.
//
//   {
//     "schema_version": 1,
//     "id": "demo-api",
//     "integration_branch": "dev",
//     "worktree_copy_files": [".claude/settings.local.json"]
//   }
//
// The file is the project's own, so every clone and every person reads the same.
// Where a project is on one machine is not in it: that stays in the person's
// registry, which is filled in from this file when a command runs in the project.
//
// The integration branch used to be in two places, the person's registry and the
// gate settings, read by different commands. A project with this file has it in
// one. A project from before still has the old places read, in that order.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { usageError } from './errors.mjs';

export const PROJECT_FILE = path.join('.asdk', 'project.json');
export const DEFAULT_INTEGRATION = 'dev';

const ID = /^[a-z][a-z0-9-]*$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9_./-]*$/;
const KNOWN = new Set(['schema_version', 'id', 'integration_branch', 'worktree_copy_files']);
const BACKSLASH = String.fromCharCode(92);
const BOM = String.fromCharCode(0xfeff);

export const isProjectId = (id) => typeof id === 'string' && ID.test(id) && id.length <= 64;
export const isBranchName = (name) => typeof name === 'string' && BRANCH.test(name) && name.length <= 200 && !name.includes('..');
/** A path that stays inside the project it is named from. */
export const staysInside = (file) => typeof file === 'string' && file !== '' && !path.isAbsolute(file) && !file.split(BACKSLASH).join('/').split('/').includes('..');

/** Throws a usage error that names the fault; returns the settings as they are. */
export function checkProjectSettings(value, where = PROJECT_FILE.split(path.sep).join('/')) {
  const fail = (message) => {
    throw usageError(`${where}: ${message}`);
  };
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('must be an object');
  if (value.schema_version !== 1) fail('schema_version must be 1');
  for (const key of Object.keys(value)) if (!KNOWN.has(key)) fail(`unknown setting "${key}"`);
  if (!isProjectId(value.id)) fail('id must be lowercase letters, digits and -, starting with a letter (for example "demo-api")');
  if (value.integration_branch !== undefined && !isBranchName(value.integration_branch)) fail('integration_branch must be a branch name');
  if (value.worktree_copy_files !== undefined && !(Array.isArray(value.worktree_copy_files) && value.worktree_copy_files.every(staysInside))) {
    fail('worktree_copy_files must be a list of paths inside the project');
  }
  return value;
}

/** The project's own settings, or null when `top` has no project file. */
export function readProjectSettings(top) {
  const file = path.join(top, PROJECT_FILE);
  if (!existsSync(file)) return null;
  let value;
  try {
    const text = readFileSync(file, 'utf8');
    value = JSON.parse(text.startsWith(BOM) ? text.slice(1) : text);
  } catch (err) {
    throw usageError(`${PROJECT_FILE.split(path.sep).join('/')} is not valid JSON: ${err.message}`);
  }
  return checkProjectSettings(value);
}

/** What the gate settings say the integration branch is, for a project from before the project file. */
function branchOfGateSettings(top) {
  try {
    const text = readFileSync(path.join(top, '.asdk', 'gates.json'), 'utf8');
    const gates = JSON.parse(text.startsWith(BOM) ? text.slice(1) : text);
    return isBranchName(gates?.integration_branch) ? gates.integration_branch : null;
  } catch {
    return null;
  }
}

/**
 * The branch a project's work is integrated on.
 * @param {string} top the project's main checkout
 * @param {{ integration_branch?: string } | null} entry the project's entry in the person's registry, if any
 */
export function integrationBranch(top, entry = null) {
  return readProjectSettings(top)?.integration_branch ?? entry?.integration_branch ?? branchOfGateSettings(top) ?? DEFAULT_INTEGRATION;
}

/** Untracked files that a new worktree gets a copy of. */
export function worktreeCopyFiles(top, entry = null) {
  return readProjectSettings(top)?.worktree_copy_files ?? entry?.worktree_copy_files ?? [];
}
