# ADR-0007: Merging follows the effective risk, under the integration branch's rules

- **Status:** Accepted
- **Date:** 2026-11-24

## Context

Human review time is the largest cost the efficiency score divides by. Reviewing
every change in full wastes it; reviewing none lets risky changes through. The
amount of checking should follow the risk of the change, and three things make
that hard:

- A task's declared risk is a guess made before the work, by the person or agent
  who wants the work to be easy to merge.
- A verdict is only meaningful for the commit it looked at. Rebasing, a later
  fix-up commit or a merge creates a different tree.
- The rules live in the repository. A branch that edits `.asdk/gates.json` could
  relax the very policy that decides whether it may merge.

## Decision

1. **Effective risk is the higher of the declared risk and a path minimum.**
   `.asdk/risk-paths.json` maps path globs to a minimum risk; the gate diffs the
   commit it verifies against the merge base with the integration branch and
   takes the highest match. Paths can raise a task's risk, never lower it. The
   gate summary records all three values, and the gate output names the paths.
2. **A merge policy per risk level**, in `.asdk/gates.json`: which gate must pass
   and how many reviews (`any`, `agent`, `human`) must pass. The demo uses G1 for
   low; G2 and one review for medium; G2 and an agent and a human review for high
   and critical. Critical is treated as high until a stricter rule is needed.
3. **Every verdict is bound to the exact commit that is merged.** `wt finish`
   rebases first, then gates and checks reviews on the rebased commit, and
   merges only while the integration branch is still its ancestor. A review is
   recorded with `task verify --check review --sha <commit>`; one without a
   commit is refused. A failing review on that commit blocks the merge until a
   human passes it; fixing the branch makes a new commit that needs new reviews.
4. **The rules come from the integration branch.** `wt finish` reads the policy,
   the gates and the risk paths from the main checkout, which must be on the
   integration branch and clean. Changes to those files take effect only once
   merged, and the demo marks `.asdk/**`, `.claude/**`, `AGENTS.md` and
   `CLAUDE.md` as high risk, so changing them needs a human review.
5. **Pushing to `main` is a separate, human step.** G3 (clean tree, then the full
   checks) verifies the commit to be pushed; with `push_check.block` the
   pre-push hook refuses a commit without a passing G3 run. Nothing merges into
   `main` automatically.
6. **A change stays inside the scope of its brief** (added 2026-11-27). After
   the gate passes, `wt finish` compares the changed files, deleted ones too,
   with the `scope` of `briefs/<TASK-ID>.json` as the integration branch has it:
   a file that matches a `forbidden_paths` glob, or no `allowed_paths` glob, is
   outside, and the change is not merged, whatever its risk. A branch cannot
   widen its own scope, because its copy of the brief is not the one read. Only
   a person clears it: their latest review of that exact commit must pass; an
   agent's review does not. A task without a brief on the integration branch
   has no scope to check, and `wt finish` says so. This is not a setting.
7. **A review recorded with the id of its change counts for that change**
   (added 2026-12-10; it changes decision 3 for reviews, not for the gate).
   `wt finish` rebases, so a change that waits for a person while another task
   is merged gets another commit, and every review of it was lost: the person
   was asked again, the reviewer agents ran again, and a review that had failed
   was gone with the commit it was on. A review now may carry the id of the
   change its commit carries ([metrics.md](../metrics.md#what-a-version-of-a-change-is)):
   it counts for the commit it names and for any commit that carries the same
   change. The reviewer agents and the commands of a person in the flow record
   it ([ADR-0013](0013-task-flow.md)); `task verify --check review` does not,
   and such a review counts for its commit alone, as before. A failed review
   stands the same way, and so does what a person accepted outside the scope.
   The gate is not changed: it runs on the commit that is merged, every time.
   What a review of the change does not say is that the change still fits what
   was merged meanwhile; the gate on the rebased commit is what looks at that.

## Consequences

- Low-risk work merges into `dev` without a person, which is where the time is
  saved; the person reviews what the paths say is risky.
- A task that touches a risky path waits for reviews even if it was declared
  low. The demo's DEMO-001 does: it changes the HTTP layer and becomes medium.
- A low-risk change that leaves its brief's scope no longer merges without a
  person, although low risk needs no review. Before decision 6 only a reviewer
  run caught that ([ADR-0009](0009-reviewer-agents.md)), and low risk has none.
- A brief has to be on the integration branch before its task starts for the
  scope to count. A brief that is not valid there stops the merge until it is
  repaired.
- Review counts are configuration, so P6b can take them from the plan profile
  (more independent verifiers on a large plan) without changing this rule.
- Reviewer agents themselves arrive in P8; until then a review is whatever an
  agent or a human records, and its quality is not measured.
- `git push --no-verify` still bypasses the hook. The push check then reports
  the commit as `missing`, so the bypass is visible, not prevented.
