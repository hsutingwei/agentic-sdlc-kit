// asdk wt new <ID> [--slug <text>] [--json]
// asdk wt finish <ID> [--gate <name>]
// asdk wt list [--json]

import { existsSync } from 'node:fs';
import { parse } from '../../core/cli.mjs';
import { usageError } from '../../core/errors.mjs';
import { briefPath } from '../../governance/gate/brief.mjs';
import { printGateResult } from '../../governance/gate/cli.mjs';
import { finishWorktree, listWorktrees, newWorktree } from '../lib/worktree.mjs';

/** Where a person is asked, they get a page to read; a page that cannot be written stops nothing. */
async function sayPage(env, id, out) {
  try {
    const { writeReviewPage } = await import('../../governance/review/page.mjs');
    out(`a page for the reviewer: ${writeReviewPage(env, { taskId: id }).file}`);
  } catch {
    // The commands above are enough to go on.
  }
}

const USAGE = 'asdk wt new <ID> [--slug <text>] [--json] | asdk wt finish <ID> [--gate <name>] | asdk wt list [--json]';

// What became of a merged task's worktree, for a person.
const LEFT = {
  waiting: 'is still in use and was left',
  kept: 'was left as it is',
};
const LATER = 'It is removed at the next wt new, wt list or task end. Nothing has to be run again.';

function sayCleanup(result, out) {
  const { cleanup } = result;
  if (cleanup.state === 'removed') return;
  // The folder is gone and it is the branch that stayed.
  if (cleanup.branch && !existsSync(result.path)) {
    out(`the worktree is removed and its branch was left: it has ${cleanup.detail} (${cleanup.branch})`);
    out(`It is tried again at the next wt new, wt list or task end. To delete it yourself when nothing on it is needed: git branch -D ${cleanup.branch}`);
    return;
  }
  out(`the worktree ${LEFT[cleanup.state]}${cleanup.detail ? `: it has ${cleanup.detail}` : ''} (${result.path})`);
  out(cleanup.state === 'waiting' ? LATER : 'Nothing in it is removed. Take what you need out of it, then delete the folder yourself.');
}

export async function runWt(argv, { env, out }) {
  const [sub, ...rest] = argv;
  if (sub === 'new') {
    const { values, positionals } = parse(rest, { slug: { type: 'string' }, json: { type: 'boolean' } }, { positionals: 1, usage: USAGE });
    if (positionals.length !== 1) throw usageError(`usage: ${USAGE}`);
    const wt = newWorktree(env, { taskId: positionals[0], slug: values.slug });
    if (values.json) out(JSON.stringify(wt));
    else {
      out(`created ${wt.path}`);
      out(`branch  ${wt.branch}`);
      if (wt.copied.length) out(`copied  ${wt.copied.join(', ')}`);
    }
    return 0;
  }
  if (sub === 'finish') {
    const { values, positionals } = parse(rest, { gate: { type: 'string' } }, { positionals: 1, usage: USAGE });
    if (positionals.length !== 1) throw usageError(`usage: ${USAGE}`);
    const id = positionals[0];
    const result = finishWorktree(env, { taskId: id, gate: values.gate });
    if (result.already) {
      out(`${id} is merged already: ${result.head_sha.slice(0, 12)} as ${result.merge_sha.slice(0, 12)}${result.cleanup.state === 'removed' ? '; worktree and branch removed' : ''}`);
      sayCleanup(result, out);
      return 0;
    }
    printGateResult(result.gate, out);
    if (result.reason === 'gate') {
      out('not merged: the gate did not pass. Fix the branch in the worktree and run wt finish again.');
      return 1;
    }
    const { scope } = result;
    if (result.reason === 'scope') {
      const sha = result.head_sha;
      out(`not merged: ${scope.outside.length} changed file(s) are outside the scope of ${result.brief_from === 'record' ? 'the brief recorded for the task' : briefPath(id)}:`);
      for (const o of scope.outside) out(`  ${o.path}  ${o.reason === 'forbidden' ? `forbidden by ${o.glob}` : 'not in the allowed paths'}`);
      out('Bring the branch back inside the scope (a new commit needs new reviews), or a human may accept this commit with a passing review:');
      if (result.change_id) out(`  asdk flow approve ${id} --change ${result.change_id.slice(0, 12)}   (of the change, at whatever commit a rebase gives it; it goes on to the merge)`);
      out(`  asdk task verify ${id} --check review --result pass --executor human --sha ${sha}`);
      out('then run wt finish again; the commit stays the same while the integration branch does not move.');
      await sayPage(env, id, out);
      return 1;
    }
    if (result.reason === 'reviews') {
      const { reviews, risk, head_sha: sha } = result;
      if (reviews.blocked) out(`not merged: a review of ${sha.slice(0, 12)} failed. Fix the branch (a new commit needs new reviews), or a human may overrule it with a passing review of this commit.`);
      else {
        const basis = result.rule.from_profile ? (result.profile ? ` (verifiers from profile ${result.profile})` : ' (task without a profile: 1 verifier)') : '';
        out(`not merged: ${risk.effective} risk needs ${reviews.missing.join(' and ')} of ${sha.slice(0, 12)}${basis}.`);
      }
      if (result.change_id) out(`a person passes the change and goes on to the merge with: asdk flow approve ${id} --change ${result.change_id.slice(0, 12)}`);
      out(`record a review with: asdk task verify ${id} --check review --result pass|fail --executor agent|human --sha ${sha}`);
      out('then run wt finish again; the commit stays the same while the integration branch does not move.');
      await sayPage(env, id, out);
      return 1;
    }
    if (!scope) out(`scope not checked: the integration branch has no ${briefPath(id)}, and no brief is recorded for the task`);
    else if (result.scope_accepted) out(`${scope.outside.length} changed file(s) outside the brief's scope were accepted by a human review: ${scope.outside.map((o) => o.path).join(', ')}`);
    out(`merged ${result.head_sha.slice(0, 12)} as ${result.merge_sha.slice(0, 12)}${result.cleanup.state === 'removed' ? '; worktree and branch removed' : ''}`);
    sayCleanup(result, out);
    return 0;
  }
  if (sub === 'list') {
    const { values } = parse(rest, { json: { type: 'boolean' } }, { usage: USAGE });
    const list = listWorktrees(env);
    if (values.json) out(JSON.stringify(list));
    else if (list.length === 0) out('no worktrees');
    else {
      const says = { open: 'open', waiting: 'merged, waiting to be removed', kept: 'merged, left as it is' };
      for (const w of list) out(`${w.project_id}  ${w.task_id}  ${says[w.state]}${w.detail ? ` (${w.detail})` : ''}  ${w.branch}  ${w.path}`);
    }
    return 0;
  }
  throw usageError(`usage: ${USAGE}`);
}
