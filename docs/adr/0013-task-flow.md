# ADR-0013: Read a task as one flow of stages

- **Status:** Accepted for the first of four parts (reading the flow). The
  parts that run stages and stop for a person are planned and not decided here.
- **Date:** 2026-12-10

## Context

A task goes through the same things whoever does the work: a brief, a change,
a report, the gate and the scope, reviews, the merge, and the acceptance that
ends it. The kit checks each of them, with a command of its own: `asdk
agent-report check`, `asdk wt finish`, `asdk review run`, `asdk task verify`,
`asdk task end`. Nothing showed them as one thing. To know where a task stood,
a person read the output of the last command, and what an earlier command had
found was in the records and nowhere on screen.

`asdk wt finish` is the one place that stops a task, and it waits for a clean
branch, the gate, the scope and the reviews. It does not ask whether a brief is
there, nor whether the agent's report was checked. The roadmap asks for both
as checkpoints (R5).

One more thing was known from the change id
([metrics.md](../metrics.md#what-a-version-of-a-change-is)): a report is checked
when the agent hands back, before `wt finish`, and the rebase there gives the
change another commit whenever another task was merged meanwhile. Told by
commit, a checked report would be lost at the first rebase.

## Decision

1. **Eight stages, in this order**: brief, implementation, report check, gate
   and scope, agent review, person review, merge, acceptance.

2. **A stage is judged by what it left**, in the kit's records and in the
   repository, and never by what an agent says of itself. The one thing taken
   from an agent's word is that it could not finish: that waits for a person and
   is not a failure.

3. **Nothing is stored for the flow.** `asdk flow status <ID>` works it out from
   the events and from git every time, as task state is
   ([ADR-0002](0002-append-only-events.md)). It reads only: it runs no check and
   writes nothing, and it ends with exit 0 whatever the stages say.

4. **Seven states.** `passed`: the records show it. `owed`: not there, and
   someone can do it now. `failed`: tried, and it did not pass. `waiting_person`:
   only a person can go on. `not_required`: not asked of this task. `missed`:
   the task was merged without it. `unknown`: the records cannot tell. A merge
   from before something was recorded is `unknown` there, not `passed`.

5. **A report check counts for the change, not for the commit.** It counts for
   the commit a task is at when the commit it was made on carries the same
   change id. A check whose commit is no longer in the repository cannot be
   compared: the stage is then `unknown`, and is not taken for a missing report.
   Gate runs and reviews stay per commit, as the merge policy has them
   ([ADR-0007](0007-risk-and-merge-policy.md)): each vouches for one commit.

6. **What `wt finish` does not wait for is said.** Every stage carries `held`.
   The brief, the report check and the acceptance are not held. Where the task
   stands (`at`) is the first open stage among those that are held, and the
   first of the others when none of those is open; an open stage nothing waits
   for is listed beside it.

7. **A low-risk task is not asked for a brief or a checked report.** Below
   medium effective risk both are `not_required` when they are not there. One
   that is there is still judged: a report that disagrees with the commit is
   `failed` at any risk.

8. **Who can go on is part of the answer**: the kit (a command it can run),
   whoever implements, or a person, with the command where there is one. After
   a failed review by an agent that is a person: the kit does not send a change
   back on its own in this part.

## Alternatives considered

- **A state file per task, updated by each command.** Faster to read, and it
  can disagree with the events and with git: a commit made by hand, a review
  recorded from another machine. The records are small enough to read each time.
- **Report checks told by commit**, as the reviewer's page reads them. Simpler,
  and wrong after every rebase, which is where a task that waited for a review
  always is.
- **Hold the brief and the report in `wt finish` now.** It would change what
  merges in every project that uses the kit, before the part that runs the flow
  is there to say why it stopped. They are shown as owed first.
- **One state for "not there"** in place of `owed`, `missed` and `unknown`. A
  task that was merged without a report and a task whose records are too old to
  say are different things to a person who reads them.

## Consequences

- One command says where a task stands and what the next command is. The
  commands that do the work are the ones there were.
- The flow can say a stage is owed that nothing waits for. That is the gap the
  next part closes; until then the output marks it.
- A task with no worktree has no commit to read: its stages are `unknown`.
- For a task that is merged, the reviews are counted against the policy as it
  is now. A policy that was changed since shows as `unknown`, not as a fault.
- A branch that was merged by hand, without `wt finish`, is not told apart from
  a branch with no commits.
- Not here: running the stages in turn (`asdk flow next`), sending a change
  back after a proven finding, a limit on reviewer runs, the two commands
  "approve and merge" and "accept and end", and an implementer started by the
  kit.
