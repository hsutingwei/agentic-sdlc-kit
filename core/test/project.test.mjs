import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSandbox } from '../../test/helpers/sandbox.mjs';
import { checkProjectSettings, integrationBranch, readProjectSettings, worktreeCopyFiles } from '../project.mjs';

function project(t, files = {}) {
  const sb = createSandbox(t, 'project-file');
  const top = sb.join('專案 夾');
  mkdirSync(path.join(top, '.asdk'), { recursive: true });
  for (const [name, value] of Object.entries(files)) writeFileSync(path.join(top, '.asdk', name), typeof value === 'string' ? value : JSON.stringify(value));
  return top;
}
const OWN = { schema_version: 1, id: 'demo-api', integration_branch: 'trunk', worktree_copy_files: ['.claude/settings.local.json'] };

test('a project file is read as it is, with or without a byte order mark; none is null', (t) => {
  assert.deepEqual(readProjectSettings(project(t, { 'project.json': OWN })), OWN);
  assert.deepEqual(readProjectSettings(project(t, { 'project.json': String.fromCharCode(0xfeff) + JSON.stringify(OWN) })), OWN);
  assert.equal(readProjectSettings(project(t)), null);
  assert.throws(() => readProjectSettings(project(t, { 'project.json': '{ "id": ' })), /\.asdk\/project\.json is not valid JSON/);
});

test('a project file with a fault is refused with the fault named', () => {
  const faulty = (change, message) => assert.throws(() => checkProjectSettings({ ...OWN, ...change }), message);
  faulty({ schema_version: 2 }, /schema_version must be 1/);
  faulty({ id: 'Demo API' }, /id must be lowercase letters/);
  faulty({ id: undefined }, /id must be lowercase letters/);
  faulty({ integration_branch: 'a b' }, /integration_branch must be a branch name/);
  faulty({ integration_branch: 'a..b' }, /integration_branch must be a branch name/);
  faulty({ worktree_copy_files: ['../outside'] }, /paths inside the project/);
  faulty({ worktree_copy_files: [path.resolve('absolute')] }, /paths inside the project/);
  faulty({ worktree_copy_files: 'one' }, /paths inside the project/);
  faulty({ root: 'C:/work/demo-api' }, /unknown setting "root"/);
  assert.throws(() => checkProjectSettings([]), /must be an object/);
  assert.deepEqual(checkProjectSettings({ schema_version: 1, id: 'demo-api' }), { schema_version: 1, id: 'demo-api' });
});

test('the integration branch has one place; a project from before has the old places read, in their order', (t) => {
  const registry = { integration_branch: 'from-registry', worktree_copy_files: ['old.txt'] };
  const gates = { gates: {}, integration_branch: 'from-gates' };

  const withFile = project(t, { 'project.json': OWN, 'gates.json': gates });
  assert.equal(integrationBranch(withFile, registry), 'trunk');
  assert.deepEqual(worktreeCopyFiles(withFile, registry), ['.claude/settings.local.json']);

  const bare = project(t, { 'project.json': { schema_version: 1, id: 'demo-api' }, 'gates.json': gates });
  assert.equal(integrationBranch(bare, registry), 'from-registry', 'a project file that does not name it leaves the old places');
  assert.deepEqual(worktreeCopyFiles(bare, registry), ['old.txt']);

  const before = project(t, { 'gates.json': gates });
  assert.equal(integrationBranch(before, registry), 'from-registry');
  assert.equal(integrationBranch(before, { id: 'demo-api' }), 'from-gates');
  assert.equal(integrationBranch(before), 'from-gates');
  assert.deepEqual(worktreeCopyFiles(before), []);

  assert.equal(integrationBranch(project(t)), 'dev');
  assert.equal(integrationBranch(project(t, { 'gates.json': '{ not json' })), 'dev', 'gate settings that cannot be read say nothing here');
  assert.equal(integrationBranch(project(t, { 'gates.json': { gates: {}, integration_branch: 'a b' } })), 'dev');
});
