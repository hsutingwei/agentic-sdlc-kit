# ADR-0013: Read a task as one flow of stages

- **Status:** Accepted, in four parts: reading the flow (decisions 1 to 8),
  going on with it (9 to 14), what a person decides (15 to 19) and an
  implementer started by the kit (20 to 26). The last part was run once with
  real agents, on two tasks ([experiments](../experiments.md), the last
  section).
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
   A gate run stays per commit: it vouches for one commit. A review counts
   for the change when it was recorded with the id of its change, and for its
   commit alone when it was not ([ADR-0007](0007-risk-and-merge-policy.md),
   decision 7).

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
   whoever implements, or a person, with the command where there is one.

9. **`asdk flow next <ID>` goes on as far as a machine can.** It reads where
   the task stands, does the one thing the kit can do there, and reads again:
   `wt finish` for the gate, the scope and the merge, a reviewer agent for a
   review that is owed. Every result is recorded by the command that made it.
   It stops in one of four ways, and the exit code says which: merged or ended
   (0), not ready or sent back to whoever implements (1), waiting for a person
   (3). Waiting for a person is not a failure.

10. **`flow next` waits for the brief and the checked report**, from medium
    risk on. `wt finish` is unchanged, so a project that does not use the flow
    merges as before.

11. **One change is sent back by the flow, per task.** A gate that fails is run
    once more on the same commit; one that passes then wavered, and nothing is
    sent back. A gate that fails twice, or a finding a reviewer proved, sends
    the change back, and that is recorded with the id of the change
    (`flow.sent_back`). Asked again about the same change, the flow gives the
    same answer and records nothing. The next time it would send a change of
    that task back, it stops for a person. A failed review with no proven
    finding is for a person from the start.

12. **Reviewer agents have a limit, and no verdict is not a failed review.**
    The flow starts as many reviewers as are still owed, and none when that
    would take the task over `max_runs_per_task` (`.asdk/review.json`, 3 when
    not set; runs started by hand count). The number 3 has no measurement
    behind it. A reviewer that ended without a verdict (a timeout, a tool it
    was not allowed, an answer that is no verdict) leaves the review owed; the
    flow does not start another by itself and stops for a person.

13. **A brief can be recorded for a task without a commit on the integration
    branch.** `asdk flow brief <ID> --file <path>` keeps the text in the kit's
    data, outside the repository, and the event keeps its hash. The brief of
    the integration branch comes first when there is one; without one, the
    recorded brief is what the scope check of `wt finish`, the report check,
    the reviewer agent and the page read. A kept file that is no longer what
    was recorded is refused. Recording again is allowed and every record is in
    the events; the flow says how many there are.

14. **Not decided by the company's list as it stands.** It asks that a finding
    of blocking level always stops for a person. Here a proven one goes back
    once without a person, because the proof is a failing test and the time
    saved is a person's; everything after that one waits for a person.

15. **A person has three commands, and names the change they read.**
    `asdk flow approve <ID> --change <id>` records a passing review and goes on
    as `flow next` does, to the merge or to whatever still stops it.
    `asdk flow refuse <ID> --change <id> --reason <text>` records one that did
    not pass, with the reason, and the change goes back to whoever implements.
    `asdk flow accept <ID> --completed-by <who>` records the acceptance and ends
    the task. The id is the one the page and the flow print, or its first eight
    characters or more. The roadmap asked for two commands; the refusal is the
    third, because without it a person who says no has only the long command,
    and nowhere to say why.

16. **A review is not recorded for a change that is no longer the one named.**
    The page is read for minutes or hours, and the branch can get another commit
    meanwhile. The command compares the id it is given with the change the
    branch carries now, and when they differ it records nothing and says so.
    What is not committed is not reviewed either.

17. **The review of a person is recorded with the id of the change**, and
    counts at the commit a rebase gives that change
    ([ADR-0007](0007-risk-and-merge-policy.md), decision 7). Without that,
    "approve and merge" would stop whenever another task was merged while the
    person read: the pass would be of a commit that is no longer the one to
    merge. The gate still runs on the commit that is merged.

18. **The same answer is on record once.** A pass of a person that stands (no
    review failed after it) is not recorded again, nor a refusal that stands,
    nor an acceptance that passed. Run again, each command says what is there
    and goes on from it. A refusal by a person does not use up the one change
    the flow sends back by itself (decision 11), and the flow runs nothing on a
    change a person refused.

19. **What is not merged is not accepted.** `flow accept` asks that the change
    was merged by the kit, and says which stages the task was merged without
    (`missed`) or the records cannot tell (`unknown`). It does not refuse for
    those: the merge is done. `asdk task end` is unchanged and still ends a
    task whatever its state; it is the command for a task that is rejected,
    given up or put off.

20. **The kit starts an implementer only when asked: `asdk flow next <ID>
    --implement`.** Where the flow would stop for whoever implements, it starts
    one headless Claude Code session in the task's worktree and goes on with
    what that session left. It is the step of the flow that costs the most
    quota, so it is said each time. Without the option nothing changes.

21. **One session is the implementer; it does not ask a sub-agent.** When the
    project has an agent definition of that name (`.claude/agents/implementer.md`,
    or the one `.asdk/implement.json` names), the session is started as that
    agent; otherwise with the kit's own short instructions. The model and the
    effort are those of the implementer of the task's profile at the risk the
    task has now. The project's rules, skills and hooks load; the person's own
    settings and MCP servers do not. A project that tried sub-agents heavily
    measured about three times the tokens and no less time of a person.

22. **It is told why a change came back, from the records.** The end of what
    the failed gate step printed (kept beside the gate summary from now on),
    the findings a reviewer proved with the test that shows each, what the
    report check found, or the reason a person gave with `flow refuse`. A
    finding nobody proved is not passed on.

23. **Its reply is its report, and the kit checks it.** The reply goes through
    the report check there was. Nothing the session says of itself moves a
    stage: after the run the flow reads the worktree and the records again.

24. **What a session the kit started may not do is said when it is started**,
    whatever the project's settings say: the commands of a person, `task end`,
    `wt finish`, `review run`, the flow itself, `git push`. What it may do
    without a person to ask is a short list the project can replace
    (`allowed_tools`). Both are rules on commands as they are written: a guard
    rail, not a sandbox.

25. **An implementer that cannot go on waits for a person; it has not failed.**
    A person is asked, with exit 3, when: the session was refused an action and
    the task is not ready; it ran out of time; it ended in an error; its reply
    held no report; the quota is nearly used up (five hours 80 %, seven days
    90 %), in which case none is started; the task has no brief.

26. **Three limits.** The kit starts at most `max_runs_per_task` implementers
    for a task (3: the first, the one change the flow sends back, one more). It
    does not start one twice for the same reason at the same commit. And the
    one automatic send-back of decision 11 still holds: a gate that fails again
    after the change came back stops for a person. The number 3 has no
    measurement behind it.

## Alternatives considered

- **A state file per task, updated by each command.** Faster to read, and it
  can disagree with the events and with git: a commit made by hand, a review
  recorded from another machine. The records are small enough to read each time.
- **Report checks told by commit**, as the reviewer's page reads them. Simpler,
  and wrong after every rebase, which is where a task that waited for a review
  always is.
- **Hold the brief and the report in `wt finish`.** It would change what
  merges in every project that uses the kit. `flow next` waits for them, and
  `wt finish` stays what it was.
- **Require the brief on the integration branch**, as before. A brief then
  needs a merge of its own before the task starts, which is the cost a project
  that tried it named first. The recorded brief gives up that the brief went
  through a merge; that it cannot be reached from the task branch stays.
- **Send back every time**, until the gate passes. An agent that cannot mend a
  change would go round with nobody looking; one automatic turn is the most
  that costs no attention.
- **A limit counted per commit.** A rebase gives a change another commit, so a
  task that waits while others merge would start reviewers without end.
- **Approve with no id**, of whatever the branch is at. Shorter, and a pass
  could then land on a commit the person never saw.
- **Name the commit and not the change.** The commit is what the page shows
  first, and it is another one after every rebase, while what the person read
  is the same.
- **Keep reviews per commit and have the approval rebase first.** The pass of
  the person would then be on the right commit, and every review by an agent
  would be on the old one: the reviewers would run again at each rebase, up to
  their limit.
- **Refuse to accept a task that was merged without a stage.** Nothing can be
  done about it then but to end the task another way, and the record would say
  less.
- **A command of its own for the implementer** (`flow implement`). Two
  commands would then walk nearly the same flow, and a script would have to
  know which to call when.
- **Start an implementer by default.** The most costly step would then happen
  to whoever typed the shortest command.
- **A main session that asks an implementer sub-agent**, as the experiments
  ran. Two layers cost more tokens for the same work, and what the inner one
  was refused is harder to read from the outside.
- **Ask a second session for a report the first did not give.** It is cheap
  in the best case, and it hides the case that matters: a session that did not
  do what it was told. A person reads what it said.
- **Leave what an implementer may not do to the project's deny rules.** A
  project that has none would then start a session that may approve its own
  change.
- **One state for "not there"** in place of `owed`, `missed` and `unknown`. A
  task that was merged without a report and a task whose records are too old to
  say are different things to a person who reads them.

## Consequences

- One command says where a task stands and what the next command is. The
  commands that do the work are the ones there were.
- `flow status` can say a stage is owed that `wt finish` does not wait for;
  the output marks it. `flow next` does wait for it.
- Whoever can run the kit's commands can record a brief, as they can record a
  review "by a person": a guard rail, not a sandbox. The records show it.
- `flow next` starts reviewer agents, which costs quota; the limit bounds it
  per task and not per day.
- A task with no worktree has no commit to read: its stages are `unknown`.
- For a task that is merged, the reviews are counted against the policy as it
  is now. A policy that was changed since shows as `unknown`, not as a fault.
- A branch that was merged by hand, without `wt finish`, is not told apart from
  a branch with no commits.
- A person who is asked runs one command, printed whole on the page and by
  the flow, in place of a review recorded on a 40-character commit and
  `wt finish` after it. The commands there were still work.
- The three commands record what a person decided and cannot know that a
  person ran them, as `asdk task verify --executor human` cannot. `asdk init`
  adds deny rules for all four to the settings of an agent, and the agent
  rules say they are a person's
  ([templates](../../governance/templates/README.md)). That covers a command
  as an agent usually writes it, and is not a boundary.
- A review recorded with `asdk task verify` carries no id of a change, so it
  still counts for its commit alone.
- With `--implement` a task of low or medium risk can go from an empty branch
  to the merge with no person in between. From high risk on the policy still
  asks for a person, and the acceptance is a person's at every risk.
- An implementer run is the most quota the flow spends at once. It is bounded
  per task and by the two quota windows, not per day.
- What a session printed is kept in the kit's data, outside the repository
  (`implement/<project>/<task>/`): the prompt, the stream and the reply. It
  can hold whatever the session read.
- How Claude Code reports a refused action in its stream is read from two
  places (a message as it happens, and the list in the result). A version
  that says it a third way would look like a session that was refused nothing.
- Run once with real agents, on two tasks: `--model` is the model that runs
  when the agent file names another, the project's hooks fire, refused actions
  are read from the stream as expected, and an implementer told why a person
  refused its change did what was asked. Being told of a failed gate or of a
  proven finding has not been tried with a real agent.
- A rebase by `wt finish` over a change to the same file gives the change
  another id (decision 5 counts on the lines around each hunk being the same).
  The checked report then no longer counts, and with `--implement` the flow
  starts an implementer only to report again. Seen once in two tasks; whether
  the id should leave those lines out is open.
- Claude Code keeps a transcript of an implementer session in the person's own
  folder for projects.
- `flow approve` waits for the brief and the checked report as `flow next`
  does. In a project that merges with `wt finish` alone, the pass is recorded
  and the command then says what the flow still asks for; `wt finish` counts
  the pass.
- Not here: an implementer started by the kit. Until then "sent back" is an
  answer of the command; whoever called it hands the findings, and the reason
  a person gave, on.
