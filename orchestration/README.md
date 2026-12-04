# orchestration

Runs several tasks in parallel without them colliding, with the planner able
to read the source it plans and reviews.

- **P1 (done)** – `asdk wt new` / `asdk wt finish`: one git worktree per task, branched from `dev`; finish rebases onto the latest `dev`, runs the gate on the rebased commit, and merges with `--no-ff` only when it passes.
- **R1 (done)** – The merge is what `wt finish` is for; removing the worktree is tidying up. `wt finish` records the merge first and ends with exit 0 also when the worktree cannot be removed (on Windows, a session that still has it open) or must not be (it got changes of its own after the merge). What is left is removed at the next `wt new`, `wt list` or `task end`, and nobody has to run anything again. Only a folder with no file in it is ever removed. `wt finish` on a task that is merged already says so and gates nothing. `asdk wt list [--json]` shows every worktree: open, merged and waiting to be removed, or merged and left as it is, with the reason. Events: `wt.finish` for the merge, `wt.cleanup` with the state (`removed`, `waiting`, `kept`) when it changes.
- **P6a (done)** – `wt finish` follows the merge policy: the gate and the reviews it requires depend on the effective risk of the rebased commit, by the integration branch's rules ([ADR-0007](../docs/adr/0007-risk-and-merge-policy.md)).
- **Scope (done)** – `wt finish` does not merge a change with a file outside the scope of the task's brief, read from the integration branch, until a person's review of that exact commit passes; a task without a brief there has no scope to check.
- **P7a (done)** – `asdk agent-report check <ID> [--file <path>] [--json]`: the report an agent hands back, checked against the task's worktree. It reads the reply from the file or from standard input, finds the report in it, and compares it with the contract, the task, the brief on the integration branch, the commit the branch is at, the files it changes, what the kit recorded for that commit, and the brief's criteria. PASS, ISSUES (each one listed) or BLOCKED; exit 0 only for PASS. Run it before `wt finish`, which may give the change a new commit. It decides no merge ([ADR-0010](../docs/adr/0010-report-verification.md)).
- **P7b to P7d** –
  - Planner workflow: one playbook per task type, and a dispatch that writes a `task-brief`, starts a sub-agent of the right model tier, checks its report, runs the gate and the reviewer, and sends a change back once.
  - Worktree pool: a fixed number of slots (the WIP limit). A slot is reused only when it is clean and its branch is merged or explicitly abandoned; reuse is a plain `git switch`, never `reset --hard`. Dependencies are reinstalled only when the lockfile hash changes.
  - Overlap warning when two active tasks declare the same paths.
  - Dispatch guard (a hook) that asks the user before starting another sub-agent when the concurrency limit is reached, and a `budget status` command.
  - Context isolation levels: `fresh` (new context, project rules) and `sterile` (only the brief's inputs).
