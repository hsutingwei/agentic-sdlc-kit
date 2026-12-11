# What the experiments found

One page. The method, every table and every limit are in
[experiments.md](experiments.md); nothing here is a number that is not there.

All runs are real Claude Code sessions on fictional tasks of the demo project.
The rules by which a result counts were written before the runs. A change is
judged by tests the agent never sees ("hidden tests"). Costs are API list prices
that the sessions report; the runs used a subscription.

| | Asked | Runs |
|---|---|---|
| [E1](#e1-does-a-cheaper-profile-do-the-same-work) | Does a cheaper profile do the same work? | 42 |
| [E2](#e2-how-often-is-an-agents-change-wrong) | How often is an agent's change wrong, and is it held back? | 48 |
| [E3](#e3-does-a-skill-pack-on-top-change-anything) | Does a skill pack on top change anything? | 64 |
| [Reports](#agent-reports-held-against-their-commits) | Does an agent's report say what its commit does? | the 154 above, then 4 |
| [Reviewer](#the-reviewer-agent-on-planted-defects) | Does the reviewer agent find defects that were planted? | 16 reviews |

## E1: does a cheaper profile do the same work?

- **Asked.** A profile says which model does which role. Does it change how many
  changes pass their first gate, how many are wrong, and what a task costs?
- **Done.** 12 small tasks with the profiles `ultra`, `max` and `pro`, 42 runs.
- **Found.** All 42 passed their first gate and pass their hidden tests. `pro`
  (sonnet, and opus only for high-risk tasks) cost about a third of the others
  per task (median USD 0.20 against 0.54 and 0.57) and took half the time. The
  reviewer agent accepted all 42 and raised nothing to act on. Under the default
  merge policy a person is asked about 8 of the 42: the high-risk ones.
- **Not shown.** Any saving of time: no run was made without the kit. What the
  reviewer does with a wrong change: there was none.

## E2: how often is an agent's change wrong?

- **Asked.** On harder tasks, each with a known way of being left half-done: how
  often is a change wrong by its hidden tests, and does the reviewer agent hold
  the wrong ones back?
- **Done.** 8 tasks with every profile twice, 48 runs.
- **Found.** No change fails its hidden tests, 0 of 48; a rate of up to about
  6 % cannot be ruled out. `pro` cost about 40 % of the others (median USD 0.37
  against 0.90 and 0.96).
  **Passing the hidden tests was not the same as being right.** On one task all
  six changes pass them and break a search that worked before. The gate and the
  hidden tests did not see it. The reviewer agent did not accept three of the
  six, each time with a test it wrote, which the kit ran and saw fail. On the 42
  changes of the other tasks it raised nothing to act on.
- **Not shown.** A rate at which the reviewer catches wrong changes: three of
  six, on one task, with one kind of fault. Whether a change that is held back
  gets fixed: the reviewer ran after the fact.
- **Found about the experiment itself.** 22 runs named a folder in the machine's
  shared temp folder, and in 20 the agent read the kit's own code. E3 gave every
  run a temp folder and a copy of the kit of its own, and checked what a run
  reached.

## E3: does a skill pack on top change anything?

- **Asked.** Does loading an external skill pack (pstack) on top of the kit
  change what an agent delivers, what it costs and how long it takes?
- **Done.** The E2 tasks with `max` and `pro`, with the kit alone and with the
  pack, twice each: 64 runs.
- **Found.** All 64 changes pass their hidden tests. By the rules fixed before
  the runs, no difference is shown: with the pack the median cost is higher in
  12 of 16 cells, where the rule asked for 13, and the time is higher in 8 and
  lower in 8. The pack did no harm that the gate, the scope check or the hidden
  tests see.
- **Not shown.** Whether a skill pack makes an agent more right: the kit alone
  was at the top of what the hidden tests measure, so there was no room. A small
  effect in either direction. The reviewer agent did not accept 5 of the 64, and
  nobody has read those five findings.

## Agent reports, held against their commits

- **Asked.** An agent ends with a report of what it did. Is it true?
- **Done.** The reports of the 154 runs, checked afterwards against the commit
  each run left.
- **Found.** No report names a wrong task, brief or commit, and none names a
  file it did not change. One report leaves files out: the one run that was sent
  back. 36 reports say themselves that a criterion is not verified.
  **153 of 154 were not in the form the contract asks for**, and the cause was
  the kit: its instructions named the field and gave no form. After they showed
  one whole report, 4 runs of 4 gave a valid one, and all 16 checks those call
  passed agree with what the gate recorded.
- **Not shown.** A rate after the fix: four runs. And a side effect that is open:
  none of the four says "not verified" any more, on tasks where earlier reports
  did.

## The reviewer agent on planted defects

- **Asked.** Does the reviewer agent find defects that are known to be there,
  and does it leave clean changes alone?
- **Done.** 8 cases, each a clean change and the same change with defects
  planted in it: 16 reviews ([results](../skill-regression/results/)).
- **Found.** 15 of 15 planted defects found, each proven by a test that fails or
  by the kit's own scope check. No finding to act on in the 8 clean changes.
- **Not shown.** Planted defects are not the mistakes agents make on their own.
  E2 has the one observation of those.

## The task flow, run once with real agents

Two tasks of the demo, started and carried by `asdk flow next --implement` with
the `pro` profile; not an experiment. A medium-risk task went from an empty
branch to the merge in one command and 70 seconds. A high-risk one was merged
after a person refused it once with a reason, which the implementer then did.
Seven agent sessions, USD 1.27 at list price. The run also found that the
kit's own rebase can make a checked report stop counting, which cost one
implementer session and is not mended
([the whole of it](experiments.md#the-task-flow-run-once-with-real-agents)).

## What the kit changed because of them

- The instructions for the implementer show one whole report, and a test holds
  that example against the contract (after the reports).
- The task whose criterion asked for more than its tests checked was corrected,
  with a test for what the reviewer had proven (after E2).
- Experiment runs no longer share a temp folder or see the kit's own checkout
  (after E2).
- Nothing was changed after E1 or E3: a cheaper profile and an added pack both
  left the results where they were.

## What none of them shows

- **A saving of time.** There is no run without the kit and no person's minutes.
  A third of the human time per task is what the kit is designed for, not
  something measured.
- **Large tasks, or a second project.** Twenty small tasks on one demo project.
- **A person's review.** One change was reviewed by a person, in a pilot.
- **macOS.** The kit is tested on Windows and Linux.
