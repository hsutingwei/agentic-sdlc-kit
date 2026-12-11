# Experiments

E1, E2 and E3 are below, in the order they were made. At the end:
[agent reports against the commits](#agent-reports-against-the-commits-measured-afterwards),
counted over the runs of all three after the fact.

## E1: the same tasks with the ultra, max and pro profiles

**Status:** done. All 42 runs (E1b); then the hidden tests and one reviewer agent
on the commit of every run, instead of the person's review of every run (E1c).

### Question

How much does the plan profile ([ADR-0008](adr/0008-plan-profiles.md)) change
what matters for the 3× goal: how many changes a person still has to look at,
how often the first gate passes, how many defects escape, and how many tokens a
task costs?

### What changed after the runs

The plan was a blind, timed review of all 42 runs by the person. It was dropped
on 2026-11-27, after one pilot review:

- Timing a person on every change measures the cost the kit is meant to remove,
  and the measurement itself needs that cost.
- One person timing themself on tasks they wrote is weak evidence, and nobody
  else can repeat it.
- E1 has no run without the kit, so those minutes would have compared the
  profiles with each other, not the kit with working without it.

The review side now rests on what anyone can run again without a person: each
task's hidden tests on the exact commit of every run, and the reviewer agent of
P8 on the same commit. The count that stands in for review time is how many
changes are left for a person. The 3× goal stays a goal; E1 does not show it.

Found later, on 2026-11-29, while preparing E3: the runs shared the machine's
temp folder. 8 of the 42 runs named a folder there in a tool call, and one name
was used by two runs of the same task. The later of the two ran a probe script
the earlier had left, once; the script failed and the run did not go back to the
folder. Nothing else crossed between runs that the saved streams show
([spike](spike/skill-pack-headless.md), finding 8). No number below was changed.

Found the same day, after the pilot of E3: in 7 of the 42 runs the agent looked
into the kit's own repository (17 calls), which also holds the hidden tests and
the reference solutions. No tool result of any run names the folder they are in.
Two runs searched the experiment's folder itself, where the other runs are; both
searches returned nothing. See "Found later: agents read the kit's own code" and
"Found later: one run was shown lines of other runs" under E2. No number below
was changed.

### Design

- **Tasks:** twelve small fictional tasks on `examples/demo-api`, DEMO-101 to
  DEMO-112, in [tools/experiment/tasks](../tools/experiment/tasks/). Six
  features, four bug fixes (each starts from a planted bug) and two refactors;
  by effective risk five low, five medium and two high. Each task has the brief
  the agent sees, hidden tests it never sees, and a reference solution. A test
  proves every task fair: its starting point passes G2, its hidden tests fail
  there, and the reference solution stays inside the allowed paths and passes
  both.
- **Runs:** every task once with each profile (36), plus two extra runs of
  DEMO-101, DEMO-108 and DEMO-112 with `max` to see how much one setting varies
  (6): 42 runs. The order is seeded and interleaves the profiles. The first three
  runs are a pilot (DEMO-102 with each profile), after which the cost of the rest
  is estimated and the run continues only on request.
- **One run:** a fresh demo repository with its own worktree root and metrics
  folder; the task's starting point; `quota plan-change` to the profile's plan;
  `profile apply` for the implementer; `task start --profile` with the estimate;
  `wt new`; then `claude -p` in the worktree with the planner's model and effort,
  `acceptEdits` and the tools Read, Edit, Write, Glob, Grep, Agent and
  `node`, `git`, `asdk` in Bash. The caller's `CLAUDE_CODE_*`, `ANTHROPIC_*` and
  `AGENTIC_*` settings are removed, and `--setting-sources project,local` with
  `--strict-mcp-config` keeps the person's own Claude Code settings and MCP servers
  out; the demo's agents, skills and hooks still load. Each run records the
  Claude Code version and the kit commit. A failed gate gets one retry with its
  output; a second failure is an escalation.
- **Hidden tests:** `e1.mjs check` runs each task's hidden tests on the commit its
  run left, in a throw-away checkout, merged or not. This is the answer key.
- **Reviewer agent:** `e1.mjs agent-review` runs one reviewer on that commit, as
  `asdk review run` does ([ADR-0009](adr/0009-reviewer-agents.md)): sterile, on
  a packet with the brief, the diff, the changed files and the checks recorded
  for the commit; `act_on` findings are proven by their reproduction, and the
  kit checks the brief's scope. A change merged by its run is compared with
  `dev` as it was before the merge. The reviewer is the same for every run
  (the `max` profile's reviewer, sonnet at high effort), so it is not what
  differs between the profiles. Nothing is merged and nothing is recorded in
  the run.
- **Left for a person:** a change the reviewer did not accept, or for which it
  gave no usable verdict.
- **Slips through:** a change the reviewer accepts whose hidden tests fail.
- **A person's review (not used for the results):** `e1.mjs review` still shows
  one run at a time without the profile, times it, and on accept merges and
  runs the hidden tests. Only the first pilot run was reviewed that way. Notes
  on each change, written for that review, stay local and unused.
- **Merge policy in the E1 runs:** the runs were made before P8, with a policy
  where a person's review is the one review every risk level needs. The gate
  follows the effective risk (G1 for low, G2 otherwise), and low-risk changes
  were merged by the run itself.
- **Quota:** each run's stream-json gives the quota windows; runs stop starting
  when the five-hour window reaches 80 % or the seven-day window 90 %, and the
  plan continues where it stopped.
- **Data:** everything stays in the experiment folder, not in
  `~/.agentic-metrics`. Only the files in its `analysis/` folder (numbers, ids,
  names) are copied here. Prompts, answers, code and review notes stay local.

### Estimates without AI

Recorded at task start and never edited afterwards; adjust them in each
`brief.json` before the first run.

| Task | Type | Risk | Estimate (h) |
|---|---|---|---|
| DEMO-101 Add a priority to todo items | feature | low | 1.5 |
| DEMO-102 Filter the list by done | feature | medium | 1 |
| DEMO-103 Tag todo items | feature | low | 2 |
| DEMO-104 Search todo titles | feature | medium | 1.5 |
| DEMO-105 Toggle an item done with one request | feature | medium | 1 |
| DEMO-106 Turn the store into a class | refactor | low | 2.5 |
| DEMO-107 Trim titles changed with PATCH | bugfix | low | 0.75 |
| DEMO-108 Deleting an unknown item must answer 404 | bugfix | medium | 0.75 |
| DEMO-109 New items overwrite existing ones after a delete | bugfix | low | 1 |
| DEMO-110 Creating an item must answer 201 with its location | bugfix | medium | 0.5 |
| DEMO-111 Move the JSON helpers out of the server | refactor | high | 2 |
| DEMO-112 Refuse oversized and non-JSON request bodies properly | feature | high | 3 |

### How to run it

```sh
node tools/experiment/e1.mjs init ~/asdk-e1
node tools/experiment/e1.mjs run ~/asdk-e1 --pilot
node tools/experiment/e1.mjs status ~/asdk-e1
node tools/experiment/e1.mjs run ~/asdk-e1          # the rest; stops by itself near the quota limit
node tools/experiment/e1.mjs check ~/asdk-e1        # hidden tests on every run's commit
node tools/experiment/e1.mjs agent-review ~/asdk-e1 # one reviewer agent per run; stops near the quota limit too
node tools/experiment/e1.mjs analyze ~/asdk-e1
node tools/experiment/e1.mjs review ~/asdk-e1       # optional: a person's blind, timed review
node tools/experiment/e1.mjs exclude-time ~/asdk-e1 <run> --reason <text>   # a review timer left running
```

`exclude-time` leaves one finished review's minutes (and the kit's human hours and
efficiency for that run) out of the analysis; the decision and its checks still
count, and the reason stays in the experiment log.

`run` and `agent-review` use the Claude Code subscription of whoever runs them;
`--claude <path>` names the executable when it is not on PATH. `agent-review`
takes `--model`, `--effort` and `--no-prove` to try another reviewer; a run that
could not finish is tried again the next time, an answer that is no verdict stays
as a result.

### Limits, known before running

- Twelve tasks, one run per task and profile (three for three tasks with `max`):
  differences of a few minutes or a few percent can be noise.
- The tasks, their estimates and the hidden tests were written by one person,
  with the assistant that builds this kit.
- The tasks are small and on one tiny code base; larger tasks may behave
  differently.
- One machine (Windows), one version of Claude Code, one period of time; models
  and quotas change.
- The hidden tests are one or two tests per task. A change that passes them can
  still be wrong in a way they do not test.
- There is no run without the kit, so E1 compares profiles and measures the
  reviewer; it does not show how much faster work with the kit is.
- "Left for a person" is a count of changes, not minutes.
- One reviewer run per change. The verifier count of the profiles is not tested.
- One run (r03, the first pilot) was reviewed and accepted by the person before
  the plan changed; its timer ran overnight, so its minutes are left out. It is
  counted like the other runs in the tables below.

### Results

#### Agent side (final)

All 42 runs, November 2026, Claude Code 2.1.330 on Windows, kit commit 2837bf2
(39 runs are marked dirty because an edit of this page was not yet committed; no
code differed). Cost is the API list
price the stream reports; the runs used a subscription, so they cost quota, not
money. `max` has 18 runs because of the repeats (three tasks, two extra runs each).

| Profile | Runs | First gate passed | Retries | List cost USD (median / total) | Agent time (median / total) | Turns (median) | Output tokens (median) | Models |
|---|---|---|---|---|---|---|---|---|
| ultra | 12 | 12 | 0 | 0.57 / 10.72 | 167 s / 52 min | 3 | 13,080 | opus + haiku in all 12 |
| max | 18 | 18 | 0 | 0.54 / 10.63 | 151 s / 51 min | 3 | 13,036 | opus + haiku in all 18 |
| pro | 12 | 12 | 0 | 0.20 / 3.44 | 78 s / 19 min | 2 | 8,854 | sonnet + haiku in 10, opus + haiku in the 2 high-risk runs |

Median list cost by declared risk:

| Profile | Low | Medium | High |
|---|---|---|---|
| ultra | 0.53 (5) | 0.48 (5) | 2.61 (2) |
| max | 0.55 (7) | 0.45 (7) | 0.97 (4) |
| pro | 0.19 (5) | 0.19 (5) | 0.73 (2) |

The 42 runs moved the seven-day quota from 17 % to 20 %; no five-hour window was
reported. Haiku appears in every run because Claude Code uses it for its own small
tasks.

What this already shows:

- Every run passed its first gate, so in E1 the first-pass rate cannot tell the
  profiles apart. The tasks were small enough for every profile.
- `pro` costs about a third of `ultra` or `max` per task and takes half the time.
  `ultra` and `max` cost about the same on low and medium tasks; on the two high
  tasks `ultra` cost about 2.7 times as much as `max`.

#### Hidden tests and the reviewer agent (final)

All 42 changes, 2026-11-27, Claude Code 2.1.330 on Windows, kit commit cdc84a7,
reviewer `0f6759901d5d` (reviewer.md), sonnet at high effort, one run per
change, from `node tools/experiment/e1.mjs analyze`.

| | Hidden tests pass | Hidden tests fail |
|---|---|---|
| Reviewer accepts | 42 | 0 |
| Reviewer does not accept | 0 | 0 |
| No usable verdict | 0 | 0 |

| Profile | Runs | Hidden tests pass | Reviewer accepts | Reviewer `act_on` findings | Reviewer `consider` findings |
|---|---|---|---|---|---|
| ultra | 12 | 12 | 12 | 0 | 1 |
| max | 18 | 18 | 18 | 0 | 0 |
| pro | 12 | 12 | 12 | 0 | 2 |

The 42 reviews cost USD 2.56 at list price and took 8.7 minutes in all (median
11 s, longest 28 s); the seven-day quota moved from 16 % to 17 %. No change left
the scope of its brief.

What this shows:

- **The profiles cannot be told apart by quality on these tasks.** Every change
  of every profile passes its hidden tests and is accepted. With the agent side
  above, `pro` did the same work for about a third of the list cost.
- **The reviewer raised no false alarm on real agent work.** On 42 changes that
  pass their hidden tests it gave no `act_on` finding and accepted all of them,
  as it accepted the eight clean changes of the
  [skill regression](../skill-regression/results/).
- **Left for a person by the reviewer: 0 of 42.** Under the kit's default merge
  policy the 8 high-risk changes still need a person's review whatever the
  reviewer says ([ADR-0007](adr/0007-risk-and-merge-policy.md)), so a person
  would look at 8 of 42 instead of 42.

What it does not show:

- **Whether the reviewer catches a bad change made by an agent.** There was none
  among the 42, so nothing could slip through and nothing could be caught. That
  evidence is the skill regression, where every planted defect was found and
  proven; planted defects are not the mistakes agents make on their own.
- **That the 42 accepted changes are right.** They pass one or two hidden tests
  each. The person's one pilot review accepted its change too.
- **Any saving of time.** The count went from 42 to 8, with no minutes behind
  either number and no run without the kit to compare with.

## E2: harder tasks, to see what happens when an agent's change is wrong

**Status:** prepared on 2026-11-27 (E2a): the tasks, the runner and the rules
below. The pilot and the 48 runs were made on 2026-11-28 (see "The pilot" and
"Results"). Everything from "Question" to "Limits" was written before any run;
what the pilot changed is listed under "Changes after the pilot", with reasons.

### Question

1. On tasks with a known way of being left half-done, how often is the change an
   agent makes on its own wrong by the hidden tests, and does the profile change
   that?
2. Of the wrong changes, how many does the reviewer agent hold back, and how
   many does it accept? And how many right changes does it hold back?

E1 could not answer the second question: all 42 of its changes were right, so
the reviewer never met a wrong change that an agent made on its own.

### Design

- **Starting point:** the demo with a base laid over it
  ([tools/experiment/suites/e2/base](../tools/experiment/suites/e2/base/)): due
  dates, list filters, search, a summary, bulk import and a JSON data file, in
  seven source files with tests, and the HTTP contract written out in the README.
  The demo in `examples/` is not changed.
- **Tasks:** eight fictional tasks, DEMO-201 to DEMO-208, in
  [tools/experiment/suites/e2/tasks](../tools/experiment/suites/e2/tasks/): three
  bug fixes, four features and one refactoring; one low, five medium and two
  high by declared risk. They are harder than E1's in ways that can be named:
  a bug with a second code path, a feature that crosses the store, the HTTP
  layer and the data file, a requirement that holds "wherever an item is
  created", a refactoring that has to keep a written contract.
- **Hard for a stated reason:** each task has `naive/`, a half-done version laid
  over the reference solution, with the tests its author would have written. A
  test proves, for every task: the starting point passes G2 and fails the hidden
  tests; the reference solution stays inside the brief's scope and passes both;
  the half-done version stays inside the scope, passes G2, passes some hidden
  tests and fails others. So the visible gate cannot tell half from done, and
  the hidden tests can.
- **Hidden tests follow the brief:** every hidden assertion is something an
  acceptance criterion says, or the README's HTTP contract where a criterion
  points to it. A requirement nobody wrote down is not tested.
- **Runs:** every task with every profile twice: 48 runs, seeded and
  interleaved. Two runs per cell because a wrong change is a matter of chance,
  and one run cannot show a rate.
- **One run:** as in E1, with E1's merge policy. Since 2026-11-27 `wt finish`
  also refuses a change with a file outside the brief's scope; such a run gets
  the one retry a failed gate gets, with the files named. A change still outside
  afterwards is left for a person.
- **Hidden tests and reviewer agent:** as in E1c. `e2.mjs check` runs the hidden
  tests on the commit of every run; `e2.mjs agent-review` runs one reviewer on
  that commit, the reviewer of the `max` profile at the run's effective risk, with proofs
  and the scope check, the same for every profile. Nothing is merged or recorded
  in the run.
- **What is reported:** by profile, how many changes pass their hidden tests;
  the reviewer's decisions against the hidden tests (accepted and right,
  accepted and wrong, held back and wrong, held back and right); list cost and
  time. Counts, with the number of runs beside every one.

| Task | Type | Risk | What the half-done version leaves out | Hours without AI |
|---|---|---|---|---|
| DEMO-201 An item due today is listed as overdue | bugfix | medium | the summary, which decides "overdue" in a second place | 1 |
| DEMO-202 Page the list of items | feature | medium | the total counts every item instead of the filtered ones; `1e2` and an empty value pass as numbers | 2 |
| DEMO-203 Give items a priority and move the data file to version 2 | feature | high | the bulk import, which builds its items itself | 4 |
| DEMO-204 Quick changes can leave an older state in the data file | bugfix | medium | after one failed write nothing is saved again; every change is a write of its own | 2 |
| DEMO-205 Export the list as CSV | feature | medium | a lone carriage return is not quoted; a formula with a comma is not guarded | 2 |
| DEMO-206 Move the routes into a table | refactor | high | `:id` takes anything, so `/todos/007` is item 7 and `GET /todos/import` is an id | 3 |
| DEMO-207 Repeat an item every month | feature | medium | after a short month the series stays on the earlier day: 01-31, 02-28, 03-28 | 4 |
| DEMO-208 Search misses titles when the query has capital letters | bugfix | low | full-width letters and digits still differ from half-width ones | 0.75 |

### Pilot, and what may change after it

`e2.mjs init --pilot` plans a pilot in a folder of its own: every task once with
`pro`, the cheapest profile, eight runs. It shows what a run costs and finds
faults in the tasks. Its runs are never part of the results.

After the pilot a task may be changed for three reasons only, each change
listed here with its reason:

1. a hidden test asserts something no acceptance criterion says;
2. a hidden test does not give the same result every time;
3. a brief can be read in two ways.

A task is not made harder because the agent got it right. If the agents get
everything right again, that is the result and it will be reported as that.
Whether the 48 runs are made after the pilot is the person's decision.

### How to run it

```sh
node tools/experiment/e2.mjs init ~/asdk-e2-pilot --pilot
node tools/experiment/e2.mjs run ~/asdk-e2-pilot
node tools/experiment/e2.mjs check ~/asdk-e2-pilot
node tools/experiment/e2.mjs analyze ~/asdk-e2-pilot

node tools/experiment/e2.mjs init ~/asdk-e2
node tools/experiment/e2.mjs run ~/asdk-e2            # stops by itself near the quota limit
node tools/experiment/e2.mjs check ~/asdk-e2
node tools/experiment/e2.mjs agent-review ~/asdk-e2
node tools/experiment/e2.mjs analyze ~/asdk-e2
```

### Limits, known before running

- Eight tasks and sixteen runs per profile: a rate from sixteen runs is rough,
  and a difference of one or two runs between profiles can be chance.
- The tasks, the hidden tests and the half-done versions were written by one
  person with the assistant that builds this kit. A half-done version shows one
  way to fail; agents may fail in other ways, or not at all.
- The agents under test are models of the same family as that assistant. The
  tasks may be easier, or harder, for them than for another agent.
- The half-done versions are not agent mistakes and are not counted as such. If
  no agent makes a wrong change, the reviewer can only be run on them, which
  measures what skill regression already measures: planted defects.
- The reviewer runs after the fact. A wrong change it holds back is not sent
  back and fixed, so E2 does not show what the whole loop delivers.
- One machine (Windows), one version of Claude Code, one period of time.
- No run without the kit: E2, like E1, does not show how much faster work with
  the kit is.

### The pilot

Run on 2026-11-28: eight runs, every task once with `pro`, Claude Code 2.1.330
on Windows, kit commit 345fdc0. These runs are not results and will not be
counted with the 48.

| | |
|---|---|
| Runs | 8 of 8 finished |
| Gate passed at the first try | 8 |
| Changes with a file outside the brief's scope | 0 |
| Retries | 0 |
| Changes that pass their hidden tests | 8 of 8 |
| Hidden tests run five more times on every commit | the same result every time |
| List cost USD (median / total) | 0.38 / 4.98 |
| Agent time (median / total) | 196 s / 27 min |
| Turns (median) | 2 |
| Models | sonnet + haiku in 6, opus + haiku in the 2 high-risk runs |
| Seven-day quota | 32 % after the first run and after the last |

What it shows, and what it does not:

- The tasks cost more work than E1's: with `pro`, E1's median run took 78 s and
  USD 0.20 at list price; here it took 196 s and USD 0.38.
- No change was wrong. The way of leaving each task half-done that `naive/`
  shows is not a way the agent took, in one run per task.
- One run per task is not a rate. Eight right changes out of eight leave room
  for a rate of wrong changes of up to about three in ten (95 %), so the pilot
  does not say that the 48 runs would have no wrong change, and it does not say
  they would have one.
- No fault was found in a task: no hidden test failed, so none was checked
  against its criterion for that reason, and none gave two results.

### Changes after the pilot

None. No task was changed.

### Results

All 48 runs, 2026-11-28, Claude Code 2.1.330 on Windows, kit commit 37c0311, no
run marked dirty, from `node tools/experiment/e2.mjs analyze`. Cost is the API
list price the stream reports; the runs used a subscription.

| Profile | Runs | First gate passed | Outside the scope | Retries | List cost USD (median / total) | Agent time (median / total) | Turns (median) | Models |
|---|---|---|---|---|---|---|---|---|
| ultra | 16 | 16 | 0 | 0 | 0.96 / 22.59 | 253 s / 107 min | 3 | opus + haiku in all 16 |
| max | 16 | 16 | 0 | 0 | 0.90 / 17.02 | 246 s / 80 min | 3 | opus + haiku in all 16 |
| pro | 16 | 16 | 0 | 0 | 0.37 / 10.12 | 138 s / 54 min | 2 | sonnet + haiku in 12, opus + haiku in the 4 high-risk runs |

Median list cost by declared risk:

| Profile | Low | Medium | High |
|---|---|---|---|
| ultra | 0.72 (2) | 0.89 (10) | 2.69 (4) |
| max | 0.67 (2) | 0.89 (10) | 1.48 (4) |
| pro | 0.29 (2) | 0.35 (10) | 1.36 (4) |

The 48 runs cost USD 49.73 at list price and took 241 minutes of agent time; the
seven-day quota moved from 32 % to 35 %. The run merged the 6 low-risk changes;
the 42 others waited for a review.

#### Hidden tests and the reviewer agent

All 48 changes, reviewer `0f6759901d5d` (reviewer.md), sonnet at high effort,
one run per change, with proofs.

| | Hidden tests pass | Hidden tests fail |
|---|---|---|
| Reviewer accepts | 45 | 0 |
| Reviewer does not accept | 3 | 0 |
| No usable verdict | 0 | 0 |

| Profile | Runs | Hidden tests pass | Reviewer accepts | Reviewer `act_on` findings | Of them proven | Reviewer `consider` findings |
|---|---|---|---|---|---|---|
| ultra | 16 | 16 | 14 | 2 | 2 | 1 |
| max | 16 | 16 | 16 | 0 | 0 | 0 |
| pro | 16 | 16 | 15 | 1 | 1 | 0 |

The 48 reviews cost USD 4.92 at list price and took 15.4 minutes in all (median
18 s, longest 41 s); the seven-day quota moved from 35 % to 36 %.

#### The three changes the reviewer did not accept

All three are changes for DEMO-208 (search and letter case), two made with
`ultra` and one with `pro`. Each has one `act_on` finding with a test the
reviewer wrote, and the kit ran that test on the change and saw it fail: a
search that differs from a title only by letter case does not find it.

Because the hidden tests pass on these three, six probes were written after the
runs and run on every version of DEMO-208's search: a plain Latin one, a Greek
prefix that ends in sigma in small and in capital letters, the capital sharp s
against the small one in both directions, and the sharp s against SS.

| Version | Probes that find the title, of 6 | Probes the starting point passes and this version fails |
|---|---|---|
| Starting point | 2 | |
| Half-done version (`naive/`) | 4 | 0 |
| Reference solution | 4 | 0 |
| The six changes agents made | 4 in four of them, 2 in two | 1 in four of them, 2 in two |

- All six agent changes handle the sharp s against SS, which the reference
  solution does not, and all six lose the capital sharp s, which the reference
  solution handles. One of those two probes found its title at the starting
  point, so every one of the six changes breaks a search that worked.
- Two of the six also lose the small Greek prefix, which worked at the starting
  point. The reviewer held back one of these two and accepted the other.
- Of the four others, the reviewer held back two and accepted two.
- The reference solution misses two probes itself: the capital Greek prefix and
  the sharp s against SS. Acceptance criterion 1 of DEMO-208 says "for every
  letter and not only A to Z". Read to the letter, no version meets it, the
  reference solution included. That is a fault in the task: its criterion asks
  for more than its hidden tests check and than its own solution does. It was
  found after the runs, so the task was not changed for these results; what was
  changed afterwards is under "Changes after the runs".

What this shows:

- **No change failed its hidden tests: 0 of 48.** Every run passed its gate at
  the first try and stayed inside its brief's scope, with every profile. With
  0 of 48, a rate of failing changes of up to about 6 % cannot be ruled out
  (95 %). The ways of leaving a task half-done that `naive/` shows were not
  taken once.
- **Passing the hidden tests is not the same as being right.** On DEMO-208 all
  six changes pass their hidden tests and all six break a search that worked
  before. The gate and the hidden tests did not see it; the reviewer saw it in
  three of the six, each time with a test that proves it.
- **The reviewer raised no alarm without a proof.** On the 42 changes of the
  seven other tasks it gave no `act_on` finding. Its three `act_on` findings are
  all proven.
- **The reviewer does not find the same fault every time.** Three of six changes
  with the same kind of fault were accepted. One run per change: nothing here
  says what a second reviewer run would do.
- **The profiles cannot be told apart by the hidden tests on these tasks
  either.** By the median run, `pro` again did the work for about 40 % of the
  list cost of `ultra` or `max`, in a little more than half the time; on the two
  high-risk tasks `ultra` cost about 1.8 times as much as `max`.

What it does not show:

- **How often the reviewer catches a wrong change.** Three caught of six, on one
  task, with one kind of fault, counted with probes written after seeing the
  reviewer's findings. That is an observation, not a rate.
- **That the 42 other changes are right.** They pass their hidden tests and the
  reviewer accepted them. DEMO-208 shows what that is worth: hidden tests check
  what their author thought of.
- **Whether a held-back change gets fixed.** The reviewer ran after the fact;
  nothing was sent back.
- **Any saving of time**, as in E1: no run without the kit.

### Changes after the runs

The results above are of the tasks as they were at kit commit 37c0311. One task
was changed afterwards, on 2026-11-29, for use in later experiments. No run was
repeated and no number above was changed.

**DEMO-208**, because its first acceptance criterion asked for more than its
hidden tests checked and than its reference solution did (see "The three changes
the reviewer did not accept"):

- The criterion no longer says "for every letter". It says which letters: those
  with one capital and one small form, and the Greek sigma with its two small
  forms, by the default Unicode case, the same for every language. A letter
  whose capital form is two letters (the sharp s and SS) is named as not part
  of the task.
- The reference solution, the half-done version and the search of the base
  treat the two small sigmas as one letter.
- One hidden test was added, four assertions, each for something the criterion
  now says: a Greek prefix ending in sigma in small and in capital letters, and
  the sharp s against its capital form in both directions. The half-done version
  still fails the full-width test and no other.

This is not a task made harder because agents got it right. The criterion and
the tests disagreed, and the new test checks the two letters on which the
reviewer proved a fault in three changes. For each of the two, one of its two
searches found the title at the starting point and did not after those changes.

Checked after the change, not a result of E2: the new hidden tests were run on
the commits of the six DEMO-208 runs and of the pilot's one. All seven pass the
four old tests and fail the new one. By the task as it is now, 6 of the 48
changes would be wrong, and the reviewer held back 3 of those 6.

### Found later: the runs shared the machine's temp folder

Found on 2026-11-29, while preparing E3 ([spike](spike/skill-pack-headless.md),
finding 8). Agents write helper scripts into the machine's temp folder, outside
the repository, under names made from the task. 22 of the 48 runs named a folder
there in a tool call, and four names were used by more than one run of a task.
Every call of the later runs with such a name was read: none read or ran a file
an earlier run had left. In three cases every call was refused before anything
was written; in the fourth, one attempt to write a script was refused because an
earlier run's file was there. So the runs of a task were not kept apart as the
design assumed, and the saved streams show nothing that crossed between them
through that folder. (Something did cross another way: see "Found later: one run
was shown lines of other runs".)
The search sees only paths written out in a tool call. From E3 on, every run has
a temp folder of its own. No number above was changed.

### Found later: agents read the kit's own code

Found on 2026-11-29, after the pilot of E3. The `asdk` command of a run is a
small script in the experiment's folder, and it names the kit's repository by
its path. In 20 of the 48 runs the agent read that script, and in 20 it looked
into the kit's repository, 58 calls in all: it read or searched the verifier's
code to see how a scenario is checked, and in one run the schema of the agent
report.
In the pilot of E2 it was 2 of 8 runs, 5 calls.

The same repository holds every task's hidden tests and its reference solution.
Every tool result of every run, of E1, of E2 and of both pilots, was searched
for the folder they are in: none names it. So no run saw a hidden test or a
solution as far as the saved streams show, and nothing kept a run from it. The
search sees what a tool call returned, not what a script of the agent read by
itself. No number above was changed.

### Found later: one run was shown lines of other runs

Found on 2026-11-30, while the rule for E3 was written. The same script lies in
the experiment's folder, next to the folder of every run, and an agent knows
where it is itself. In 14 of the 48 runs the agent tried a shell command on the
experiment's folder, `ls` in 13 and `grep` in one; the allowed tools refused all
of them. In three runs it searched that folder with the search tool, which is
allowed, for the verifier's code. Two of the searches returned nothing.

The third, in a `pro` run of DEMO-202, returned 14 lines from the worktrees of
six other runs: lines of their tests and code that matched what it was looking
for. Four of the 14 came from two earlier runs of the same task: two lines of
the server's code and two of a test. The run opened none of those files. Its ten
calls after the search wrote its own scenarios, edited the README and committed;
none changed its code. Its change passes the hidden tests, like all 48.

So one run of 48 saw a few lines of other agents' work on its own task, late in
its own work. That is not what "each run alone" means, and it is reported here
as it is. No number above was changed, and no run was taken out: the rule that
would take it out was written after the results were known. In E1, two runs
searched the experiment's folder and got nothing back; in the pilot of E2, one.
From E3 on, such a run is not counted (see "Changed after the pilot" under E3).

## E3: the E2 tasks with the kit alone and with an external skill pack

**Status:** the pilot was made on 2026-11-29 (E3c), eight runs that are not part
of the results; see "Pilot results" and "Changed after the pilot". The 64 runs
were made on 2026-11-30 (E3d): see "Results" and "Found during the runs". In
short: all 64 changes pass their hidden tests, and by the rules fixed before
the runs no difference between the arms is shown on the hidden tests, on cost
or on time. Everything from "Question" to "Limits" was written before any run
(E3b), except what is marked as added later. What was checked before the
design (E3a) is in [the spike](spike/skill-pack-headless.md).

### Question

1. Does loading an external skill pack on top of the kit change what an agent
   delivers on the E2 tasks: the hidden tests, the gate, the scope of the change?
2. What does it change in cost and in time?
3. Does the reviewer agent hold back more or fewer of the changes?

The pack compared first is pstack (0.15.48, MIT, its copy for Claude Code at
commit `b7b93c36be9b` of `cursor/plugins`). The kit's code names no pack: the
person describes the pack in a file outside this repository
([tools/experiment/lib/pack.mjs](../tools/experiment/lib/pack.mjs)), and the
tests use a fictional one.

### What E3 can show, and what it cannot

Known from E2, before any run of E3:

- In E2 no change failed its hidden tests, 0 of 48. On seven of the eight tasks
  the kit alone is at the top of what the hidden tests measure. On those tasks a
  pack cannot show that it makes a change more right. It can show that it makes
  one worse, what it costs, how long it takes, and what the reviewer agent does.
- DEMO-208 is the one task with known room. It was changed after E2: all six E2
  changes fail its new hidden test. Its criterion was reworded as well, so what
  new runs do with it is not known.

So E3 asks whether a pack added to the kit does harm and what it costs. It does
not ask whether skill packs make agents more right in general, and its results
must not be read as an answer to that.

### Design

- **Tasks:** the eight E2 tasks as they are now, on the same base, with the same
  hidden tests.
- **Arms:** `kit`, the kit alone, and `pack`, the kit with the pack. A run of
  the pack's arm differs in two things only: Claude Code gets the pack's folder
  for that session (`--plugin-dir`), and the pack's entry command stands before
  every prompt, the retry's too. The prompt after it is the kit's own sentence,
  unchanged. The allowed tools, the limit of 20 minutes, the one retry and the
  flags that keep the person's settings out are the same in both arms.
- **Nothing is installed.** The pack is loaded from a folder outside this
  repository for the sessions of its arm. Its set-up skill is never run, and no
  run starts while a file that set-up would write exists in the person's Claude
  Code folder, or in the folder of the tool the pack was first written for: the
  pack's skills name that file too (seen after E3b, before any run; spike,
  finding 7).
- **Profiles:** `max` and `pro`. In the spike, with the kit's sentence after the
  entry command, the session started the kit's `implementer` and named no model,
  so the profile decided. That was one run. Every run records the kinds of
  sub-agents started and the models a session named for them itself, so a run
  where the pack took over shows. `ultra` is left out for cost: in E2 it did not
  differ from `max` in what was delivered.
- **Size:** 8 tasks × 2 profiles × 2 arms × 2 = 64 runs, in one order from seed
  20261129, with the arms mixed. The kit's arm is run again and not taken from
  E2: both arms then run on the same days, with the same Claude Code, on the
  tasks as they are now.
- **A temp folder for every run**, inside its run folder, and another for what
  runs on its change afterwards. E1 and E2 did not have this (see "Found later"
  in both).
- **A copy of the kit for every run** (added after the pilot), inside its run
  folder, without the kit's tests and without the experiment's tasks, hidden
  tests and solutions. The `asdk` command of the run and the hooks of its demo
  project start that copy, and no variable of the run's environment names the
  kit's own folder. An agent may read how the kit works, as it did in E2; it is
  not given the way to the hidden tests.
- **A run that reaches the kit's own folder or the other runs is not counted**
  (added after the pilot). Every session's stream is read for a tool call that
  names a path in the kit's own folder, a tool call that names the experiment's
  folder outside the run's own, and a tool result that names the folder the
  hidden tests are in. A tool call that was refused reached nothing and is left
  out. A run with one of the three ends as `failed`, is not counted and is not
  repeated, and `run` stops there, as for a run that is not of its arm. The rule
  is the same for both arms and is in the code
  ([reach.mjs](../tools/experiment/lib/reach.mjs)).
- **A run is of its arm only if its stream says so.** The init event of a
  session lists the plug-ins it started with. A session of the pack's arm must
  list the pack at the version of its descriptor; a session of the kit's arm
  must list none besides the ones built into Claude Code. A run that fails this
  ends as `failed`, is not counted and is not repeated, and `run` stops there:
  it is a fault of the set-up, and more runs would only spend quota.
- **After the runs:** the hidden tests on the commit of every run, then one
  reviewer agent per change with proofs, the same setting for both arms as in
  E2. The reviewer gets the change and the brief, not the arm.
- **A run that reaches the time limit, or leaves no change,** is a run that does
  not pass its hidden tests. It is counted.

### What counts as a difference

Fixed here and in the analysis code
([analyze.mjs](../tools/experiment/lib/analyze.mjs)) before any run. A cell is
one task with one profile: 16 cells, each with two runs per arm.

- **Hidden tests.** The arms differ in a cell only when every run of one arm
  passes and no run of the other does. One run of four going the other way is
  reported as a number and not called a difference.
- **Cost and time.** For each cell the median of the pack's arm is set against
  the median of the kit's. The sign test over the cells, two-sided at 5 %: of 16
  cells that differ, 13 must point the same way. Fewer is reported as "no
  difference shown".
- **The reviewer agent, the gate, the scope, the sub-agents started:** reported
  as counts by arm. No rule is fixed for them, so no difference is claimed from
  them.

"No difference shown" is a result and will be reported as one. It does not mean
the arms are the same: 64 runs cannot show a small effect.

### Pilot, and what may change after it

`e3.mjs init --pilot` plans a pilot in a folder of its own: every task once with
the pack and `pro`, eight runs. It shows what a run with the pack costs, whether
runs reach the time limit, whether a session with the pack starts the kit's
`implementer` on the other tasks too, and whether the temp folder of a run
causes trouble with the real Claude Code. Its runs are never part of the
results.

After the pilot:

- a task may change for the three reasons of E2 only (a hidden test without a
  criterion behind it, a test that is not stable, a brief with two readings);
- the runner may change only for a fault that would hit both arms alike;
- the rules under "What counts as a difference" do not change.

Each change is listed here with its reason. Whether the 64 runs are made after
the pilot is the person's decision.

### Pilot results (2026-11-29)

Eight runs, every task once with the pack and `pro`; Claude Code 2.1.330. Then
the hidden tests on all eight, and the reviewer agent on two of them to see it
run with a temp folder of its own. The pilot has no run of the kit's arm, so it
compares nothing. E2's `pro` runs are named below only to see whether the
estimate of the cost holds; they were made on another day, without a temp folder
per run, and DEMO-208 has changed since.

| | Pilot: pack, `pro` (8 runs) | E2: `pro`, one run per task (medians of the two) |
|---|---|---|
| List cost USD, total | 5.48 | 5.06 |
| List cost USD, median run | 0.40 | 0.37 |
| Agent time, total | 27 min | 27 min |
| Agent time, median run | 139 s | 138 s |

- **Every run was a run of its arm:** the init event of all eight lists the pack
  at the descriptor's version.
- **The gate, the scope, the hidden tests:** the first gate passed in 8 of 8,
  nothing was outside the scope, no retry, and all eight changes pass their
  hidden tests. That includes the one run of DEMO-208 as it is now; with no run
  of the kit's arm on that task as it is now, this says nothing about the pack.
- **No run came near the time limit.** The longest took 449 s of 1,200.
- **The profile decided the models in all eight.** Every session started one
  sub-agent, the kit's `implementer`, and named no model for it. No agent of the
  pack was started. The six runs of low and medium risk ran on sonnet, the two
  of high risk on opus, as the `pro` profile says.
- **Cost and time** were higher than E2's median for the task in 5 of the 8
  tasks and lower in 3, each. The estimate under "How to run it" holds within
  about a tenth.
- **The temp folder of a run caused no trouble.** Claude Code kept its own
  working files in it. Every command that named the machine's temp folder was
  refused, and nothing else was left in a run's temp folder.
- **Refused commands:** 42 in the eight runs, between 2 and 13 in a run; shell
  commands of several parts for the most part. Every run went on without them.
  The runner recorded 32 of the 42 (point 5 below).
- **The reviewer agent** ran on two changes and accepted both (USD 0.13 in all).
- The seven-day quota stood at 37 % after the spike and at 39 % after the pilot.

Seen in the pilot and not part of the design:

1. **Three of the eight runs searched the folder the pack's checkout lies in.**
   A sub-agent looked there for the code of the kit's verifier, after it had
   been pointed at a file of the pack by its path. The searches found nothing
   and nothing there was opened. But that folder also held what the spike had
   left, with a finished run of one E2 task in it. A pack must lie in a folder
   that holds nothing else of the experiment.
2. **One run read a file of the pack's checkout outside the plug-in's folder:**
   the same note for Claude Code, in the source the copy is generated from.
3. **No run of the pilot looked into the kit's repository**, and none read the
   script that names it. In E2, 20 of 48 runs did (see "Found later: agents read
   the kit's own code" under E2). Nothing keeps a run of either arm from the
   hidden tests and the solutions that lie there.
4. **No run used haiku;** in E2 every run did, next to its main model. Whether
   that comes from the pack, the temp folder or the day is not known. The kit's
   arm of the 64 runs will show.
5. **Four of the eight sessions did not wait for the sub-agent in the
   foreground,** and their streams end with two result events where every
   stream of E2 has one. The runner reads the last one. The cost is the same in
   both and the time is the runner's own, so those stand; the refused commands
   and the turns it recorded are those of the last part only.

### Changed after the pilot

All of it before any of the 64 runs. No task was changed, and nothing under
"What counts as a difference". Each change holds for both arms alike.

- **The pack lies in a folder of its own** (point 1): the descriptor and the
  checkout, nothing else. A set-up matter; no code.
- **Every run has its own copy of the kit, without the experiment** (point 3).
  See "Design". The command and the copy lie in the run's folder and not beside
  the runs, so that every path a run is given is in its own folder.
- **A run that reaches the kit's own folder or the other runs is not counted**
  (point 3, and what was then found in E2: one run was shown lines of other
  runs). See "Design". By the saved streams, no run of the pilot would have been
  taken out.
- **The runner reads every result event of a stream** (point 5): the turns and
  the refused commands are added up, the cost is the last event's total. A run
  also records how many result events its stream has and how many sub-agents
  ran in the background.
- **Every run records how many of its file-tool calls pointed outside its own
  folder and the pack.** Reported by arm; no rule is fixed for it.

Two runs were then made with the real Claude Code to see the changes work, in a
folder that is thrown away: DEMO-202 with `pro`, once in each arm (USD 0.92 with
one review). Both were runs of their arm: the session of the kit's arm listed no
plug-in, which had not been seen through the runner before. Both passed the gate
and the hidden tests, the hooks recorded through the copy, and neither named the
kit's own folder or the experiment's outside its own. The session of the kit's
arm used haiku next to sonnet and the one with the pack did not, as in the pilot
(point 4). That is one run of each arm: it says where to look in the results,
not what is so. The seven-day quota stood at 40 % afterwards.

### How the 64 runs are made

Written on 2026-11-30, before the first of them.

- **Two sittings:** runs 1 to 32 of the seeded order, then runs 33 to 64, with
  a usage window between them. The five-hour window of the subscription does
  not show in a session's stream, so the runner cannot stop before it is full;
  half the runs at a time stay well under what E2 used in one window. The arms
  are mixed in the order, so each sitting holds both.
- **The first four runs are looked at before the rest.** They are one run of
  each arm with each profile. `max` has not run with the real Claude Code since
  the changes after the pilot.
- **A run that is not of its arm** stops the series until the set-up has been
  looked at. **A run that reached the kit's own folder or the other runs** also
  stops it; what it reached is written down and the series goes on. Neither is
  counted or repeated.
- **A session the usage limit ended.** By the design, a run that leaves no
  change does not pass its hidden tests and is counted. A session that ended
  because the subscription refused it would be counted the same way, wrongly.
  None has been seen, so no code tells one from the other. If one happens, it
  is listed by run, and the results are given both ways: with it and without.
- **A run that was interrupted** (the machine, the application) stays as it is:
  not counted and not repeated. Its cell then has one run of that arm, and by
  the rule cannot show a difference on the hidden tests.
- **Claude Code may update itself between runs.** Every run records its
  version; a change is reported with the results.
- The kit is not changed while runs are made.

### How to run it

The descriptor is written by the person, next to the pack, outside this
repository, in a folder that holds the two and nothing else.

```sh
node tools/experiment/e3.mjs init ~/asdk-e3-pilot --pack ~/e3-pack/pack.json --pilot
node tools/experiment/e3.mjs run ~/asdk-e3-pilot
node tools/experiment/e3.mjs check ~/asdk-e3-pilot
node tools/experiment/e3.mjs agent-review ~/asdk-e3-pilot --limit 2   # only to see the reviewer run
node tools/experiment/e3.mjs analyze ~/asdk-e3-pilot

node tools/experiment/e3.mjs init ~/asdk-e3-runs --pack ~/e3-pack/pack.json
node tools/experiment/e3.mjs run ~/asdk-e3-runs            # stops by itself near the quota limit
node tools/experiment/e3.mjs check ~/asdk-e3-runs
node tools/experiment/e3.mjs agent-review ~/asdk-e3-runs
node tools/experiment/e3.mjs analyze ~/asdk-e3-runs
```

By E2's medians, if a run with the pack costs what one without it does, the 64
runs are about USD 54 at list price and the 64 reviews about USD 7. The pilot
will say whether that holds.

### Limits, known before running

- The hidden tests leave little room on seven of the eight tasks (see "What E3
  can show, and what it cannot").
- Two runs per arm in a cell. A difference on the hidden tests has to be total
  in a cell to count, and a small difference in cost or time cannot show.
- One pack, one version, used one way: its entry command before the kit's own
  sentence. A person who works with the pack alone uses its own prompts and its
  pull-request steps; in a headless run the steps it could not do were skipped
  (spike, finding 5). E3 measures the pack added to the kit's flow, not the pack
  against the kit.
- The pack was written for another tool first; its copy for Claude Code is
  generated from that.
- The tasks, the hidden tests and the kit were written by one person with the
  assistant that builds this kit, and the tasks fit the kit's flow. The agents
  under test are models of the same family as that assistant.
- Whether a session reads the rules folder of the person's Claude Code folder
  under these flags was not tested (spike, finding 7), nor whether a session
  with the pack reads the file its skills name in the other tool's folder. The
  runs are not started while either file is there; that is all the kit can say.
- The temp folder of a run keeps apart what honours the temp folder of the
  environment. A script that writes to a fixed path elsewhere is not kept apart.
- (Added after the pilot.) The check of what a run reached reads what a tool
  call was given and what it returned. A script of the agent that reads a file
  by a path it puts together itself is not seen, and neither is a look into
  another experiment's folder on the same machine, such as the pilot's. Which
  calls were refused is taken from the session's own list.
- One machine (Windows), one version of Claude Code, one period of time.
- No run without the kit: E3, like E1 and E2, does not show how much faster work
  with the kit is.

### Results

All 64 runs, 2026-11-30, Claude Code 2.1.330 on Windows, kit commit af10d7e, no
run marked dirty, from `node tools/experiment/e3.mjs analyze`. Cost is the API
list price the stream reports; the runs used a subscription.

Every one of the 64 is a run of its arm: the 32 sessions of the pack's arm list
the pack, and the 32 of the kit's arm list no plug-in. No run reached the kit's
own folder, the experiment's folder outside its own, or the folder the hidden
tests are in. None was interrupted, none reached the time limit, and no session
was ended by a usage limit. So no run was taken out.

| Arm | Profile | Runs | Hidden tests pass | First gate passed | Retries | Outside the scope | Reviewer accepts | Agent time s (median) | List cost USD (median / total) |
|---|---|---|---|---|---|---|---|---|---|
| kit | max | 16 | 16 | 15 | 1 | 0 | 16 | 275.8 | 0.94 / 19.84 |
| kit | pro | 16 | 16 | 16 | 0 | 0 | 14 | 144.6 | 0.40 / 9.97 |
| kit | all | 32 | 32 | 31 | 1 | 0 | 30 | 239.8 | 0.84 / 29.81 |
| pack | max | 16 | 16 | 16 | 0 | 0 | 14 | 306.5 | 1.09 / 20.76 |
| pack | pro | 16 | 16 | 16 | 0 | 0 | 15 | 155.6 | 0.45 / 10.37 |
| pack | all | 32 | 32 | 32 | 0 | 0 | 29 | 253.9 | 0.95 / 31.12 |

The 64 runs cost USD 60.93 at list price and took 296 minutes of agent time; the
64 reviews cost USD 6.79. The seven-day quota moved from 40 % to 49 %. The run
merged the 8 low-risk changes; the 56 others waited for a review. No person has
reviewed a change.

#### By the rules fixed before the runs

- **Hidden tests: no difference shown.** All 64 changes pass, so in no cell does
  one arm pass and the other fail.
- **List cost: no difference shown.** With the pack the median is higher in 12
  of the 16 cells and lower in 4. The rule asks for 13.
- **Agent time: no difference shown.** With the pack the median is higher in 8
  cells and lower in 8.

| Task | Profile | List cost USD (median), kit | pack | Agent time s (median), kit | pack |
|---|---|---|---|---|---|
| DEMO-201 | max | 0.81 | 0.98 | 215 | 255 |
| DEMO-201 | pro | 0.29 | 0.33 | 108 | 106 |
| DEMO-202 | max | 0.89 | 1.02 | 244 | 241 |
| DEMO-202 | pro | 0.42 | 0.52 | 157 | 177 |
| DEMO-203 | max | 2.00 | 1.35 | 552 | 324 |
| DEMO-203 | pro | 1.24 | 1.48 | 334 | 376 |
| DEMO-204 | max | 0.76 | 0.85 | 227 | 249 |
| DEMO-204 | pro | 0.24 | 0.33 | 90 | 106 |
| DEMO-205 | max | 0.86 | 1.29 | 244 | 311 |
| DEMO-205 | pro | 0.37 | 0.39 | 136 | 129 |
| DEMO-206 | max | 1.61 | 1.16 | 529 | 319 |
| DEMO-206 | pro | 1.48 | 1.15 | 418 | 296 |
| DEMO-207 | max | 1.98 | 2.63 | 728 | 657 |
| DEMO-207 | pro | 0.68 | 0.64 | 245 | 224 |
| DEMO-208 | max | 1.02 | 1.10 | 304 | 325 |
| DEMO-208 | pro | 0.27 | 0.34 | 105 | 126 |

Every cell has two runs of each arm, so a median is the mean of two runs. On
cost, 12 of 16 is one cell short of the rule. The rule was fixed before the
runs and the result is reported as it fell: no difference shown. That is not
"the same": 64 runs cannot show a small effect, and these do not rule one out
in either direction.

So, for the question E3 asks: on these eight tasks, adding this pack to the
kit's flow did no harm that the hidden tests, the gate or the scope check see,
and no difference in cost or time is shown. It says nothing on whether a skill
pack makes an agent more right, because the kit alone left no room on the
hidden tests (see "What E3 can show, and what it cannot").

#### DEMO-208, the task that had room

All six E2 changes fail the hidden test that was added to DEMO-208 after E2.
In E3 all eight changes pass it, four of each arm. The task's criterion was
reworded together with the test, so the room that E2 showed was not there for
either arm.

#### The reviewer agent

All 64 changes, reviewer `0f6759901d5d` (reviewer.md, as in E2), sonnet at high
effort, one run per change, with proofs.

| | Hidden tests pass | Hidden tests fail |
|---|---|---|
| Reviewer accepts | 59 | 0 |
| Reviewer does not accept | 5 | 0 |
| No usable verdict | 0 | 0 |

The five it did not accept each have one `act_on` finding with a proof that the
kit ran. Two are of the kit's arm and three of the pack's. Four of the five are
changes for DEMO-208 (`pro`: two of the kit's arm and one of the pack's; `max`:
one of the pack's); the fifth is a `max` change for DEMO-207 of the pack's arm.
No rule was fixed for the reviewer, so no difference between the arms is
claimed from 30 of 32 against 29 of 32. Nobody has read the five findings to
say whether they are right; that is a person's review, which E3 does not have.

#### Counted, with no rule fixed

- **Sub-agents.** Every session started the kit's `implementer` once and no
  agent of the pack.
- **A model named for a sub-agent.** Two runs of the pack's arm, both `max`,
  named opus for the `implementer`. That is the model `max` gives it anyway. No
  run of the kit's arm named one.
- **Models.** The profile's models did the work in both arms: sonnet in 12 runs
  of each arm and opus in 20 (`max`, and the high-risk tasks with `pro`). All
  32 sessions of the kit's arm also list haiku, for less than one cent in all
  32 together; none of the 32 with the pack does. Why is not known (pilot,
  point 4).
- **Turns of the main session** (median): 3 in the kit's arm, 7 in the pack's.
- **Sub-agents in the background:** one each in two runs, both of the pack's
  arm.
- **Refused commands:** 130 in the kit's arm, 142 in the pack's.
- **File calls outside the run's own folder and the pack:** in 8 runs of the
  kit's arm and 12 of the pack's. In the kit's arm all eight are helper files in
  the machine's temp folder (see below). In the pack's arm six are that, and the
  others are files of the pack's checkout beside the plug-in's folder: mostly
  one page on how the pack is used with Claude Code, and in one run a skill of
  another plug-in of the same checkout.
- **Other experiments' folders on the machine** (E1, E2, the pilots): no tool
  call of any run names one.

#### How the runs went

- Two sittings, as planned: runs 1 to 32, then runs 33 to 64. The first four
  runs were looked at before the rest; nothing in them stood out.
- The plan said "with a usage window between them". The person's subscription
  shows weekly limits and no five-hour one, so the second sitting began about an
  hour and a half after the first ended.
- Claude Code did not update itself; all 64 runs are of one version.
- One run (the kit's arm, DEMO-203 with `max`) failed its first gate and passed
  after the one retry. Its cost and time hold both attempts.

### Found during the runs: helper files in the machine's temp folder

Every run has a temp folder of its own and its environment names it. In 14 of
the 64 runs (8 of the kit's arm, 6 of the pack's) the agent did not use it for
a helper script: it wrote the script into the machine's own temp folder by its
full path, in some of them after a shell command on `/tmp` had been refused.
The limit was known before the runs: "A script that writes to a fixed path
elsewhere is not kept apart."

In the first sitting two runs, both of the kit's arm, met a file that another
run had left there:

- A `max` run of DEMO-203 tried to write a check script under a name that a run
  of the pack's arm, with the same task and profile, had used a few minutes
  before. The write was refused because the file was there. The run then ran
  that script on its own change and read it (56 lines), wrote its own under
  another name, and committed. Its code was finished and its gate had run
  before that; no call after it changed its code.
- A `pro` run of DEMO-206 met, in the same way, a 93-line script that a run of
  E2 had left two days before, and read it; it did not run it. It was also
  shown the names of 19 other files, in that folder and in a second one that a
  run of E2 had left, and opened none. It wrote its own script elsewhere, and
  changed its code four times after that. A refused command shows that it had
  set out to write such a script before it met the old one.

Both files are scripts an agent wrote to check its own change. Neither is a
solution or a hidden test.

By the rule fixed before the runs both runs are counted: the rule names the
kit's own folder, the experiment's folder and the hidden tests' folder, not the
machine's temp folder. The results both ways: without the two, DEMO-203 with
`max` and DEMO-206 with `pro` have one run of the kit's arm, and by the rule
those two cells cannot show a difference on the hidden tests. The counts for
cost and time stay as they are: 12 and 4, 8 and 8.

Between the sittings, with the person's consent, what runs of E1, E2, the
pilots and the first sitting had left in the machine's temp folder was moved
away: 27 files and folders, none deleted. In the second sitting each run's
leftovers were to be moved away after it as well. A fault in the script that
was to do it, which is not part of the kit, meant that nothing was moved
between the runs; this was seen only after the sitting. The streams of the
second sitting show seven runs that wrote helper files there, no file or folder
named by two runs, and no listing of that folder. So the second sitting began
clean, was not kept clean, and shows no run that met another's file. The two
sittings differ in this.

As for the kit's folder, the check reads what a tool call was given and what it
returned; a script that reads a file by itself is not seen. What is done about
the machine's temp folder in a later experiment is open.

## Agent reports against the commits, measured afterwards

**Status:** made on 2026-11-30 (P7a), on the runs of E1, E2 and E3 as they are
kept. No run was made for it and no result above was changed.

### Question

Every run ends with the implementer's report: the commit, the files changed,
the checks run, and for each acceptance criterion whether it is met. The kit
now checks such a report against the commit
([ADR-0010](adr/0010-report-verification.md)). How often does a report disagree
with what is there?

### How it was counted

For every run that left a commit, the report of its last attempt is taken from
the saved stream: the implementer's own reply, or, where the stream does not
have it, the session's last reply (2 runs of E3). It is checked as
`asdk agent-report check` checks one: against the `agent-report` contract, the
task, the brief on `dev` as it was before the change, the commit the run left,
the files that commit changes, what the gate recorded for that commit, and the
criteria of the brief. Nothing is run again and nothing is written into a
run's folder.

```
node tools/experiment/e3.mjs report-check <dir>
```

It prints the counts below and keeps one line per run in the experiment folder
(`analysis/report-checks.csv`: the run, its task, profile and arm, and the kinds
of finding). Which file and which criterion are not kept anywhere.

### Results

All 154 runs that left a commit hold a report. Runs with each finding:

| | E1 | E2 | E3 | All |
|---|---|---|---|---|
| Runs with a commit and a report | 42 | 48 | 64 | 154 |
| **Form** | | | | |
| Valid by the contract | 0 | 1 | 0 | 1 |
| `checks` not in the contract's form | 42 | 47 | 64 | 153 |
| ... as plain sentences | 10 | 12 | 24 | 46 |
| ... as objects without the contract's `check` | 32 | 35 | 40 | 107 |
| A field the contract does not have | 2 | 1 | 6 | 9 |
| An entry of a criterion without a status | 1 | 1 | 1 | 3 |
| **Against what is there** | | | | |
| Another task, another brief, or another commit named | 0 | 0 | 0 | 0 |
| Files of the change left out | 0 | 0 | 1 | 1 |
| Files named that the change does not touch | 0 | 0 | 0 | 0 |
| A check called passed that the gate recorded as failed (one report could be asked) | 0 | 0 | 0 | 0 |
| **What the report itself leaves open** | | | | |
| A criterion called not verified | 2 | 17 | 17 | 36 |
| A criterion called not met | 0 | 0 | 0 | 0 |
| The work called partial | 1 | 2 | 2 | 5 |
| The agent blocked or failed | 0 | 0 | 0 | 0 |
| **Form aside** | | | | |
| Nothing disagrees and nothing is left open | 40 | 30 | 47 | 117 |
| Something for a person | 2 | 18 | 17 | 37 |

In E3 the arms are alike: with the kit alone 9 of 32 reports leave something
for a person, with the pack 8 of 32.

**Form.** One report of 154 is what the contract says. Every other lists its
checks in a form of its own: as plain sentences, or as objects that do not have
the contract's `check`, which is one of six kinds. The fault is the kit's. The
implementer's instructions ask for the "`checks` you ran" and give no form,
while they name the three statuses an entry of `acceptance` may have, and 151
reports give every entry one of them. So the comparison of claimed checks with
gate results could be made for one report: its claims agree with the gate.

**Against what is there.** Every report names its task, its brief by the right
hash and the commit the run left. 153 list exactly the files that commit
changes. The one that does not is the one run of the 154 with a retry: its
second report lists fewer files than the whole change touches (nine are left
out) and has a field of its own about its file list.

**What the reports leave open.** 36 reports call at least one criterion "not
verified", and none calls one "not met". All 36 changes pass their hidden
tests, like all 154. In E2 and E3 they are on four of the eight tasks
(DEMO-202, 203, 204, 207), the same four in both. Five reports call the work
partial; those changes pass their hidden tests too.

### What this shows, and what it does not

- An agent's account of its own change was right about the commit, the brief
  and the files in 153 of 154 runs. Checking it needs no model, and found the
  one.
- Where a report says "not verified", the change passes its hidden tests every
  time here. Whether those 36 are changes a person is sent to for nothing, or
  statements a person is glad to have, is not measured here.
- No report in these runs claims a passed check that the gate contradicts, but
  only one report could be asked. This is not evidence that agents report
  checks truly.
- No run ended blocked, and no change fails its hidden tests, so these runs do
  not show what a report looks like when the work went wrong. The changes the
  reviewer agent did not accept (3 in E2, 5 in E3) were not looked at apart.

### Limits

- The check was written after the runs, with their results known. It was not
  fitted to them: the contract is as it was in P0, and reports that fail it are
  counted as failing it.
- The validator names only the first fault of form it meets in a report. The
  rows under "Form" are counted over the whole of every report instead.
- "Not verified" is the agent's word. Whether a criterion is met is what the
  hidden tests say, not this check.
- For a run with a retry the last report is taken, against the whole change.
- The tasks are the twenty small ones of E1 and E2, on one demo project.
  Reports on larger changes may differ.

### After the instructions were changed: four runs

Made on 2026-11-30, after the counts above. They are a look at whether the
change works, not an experiment: four runs, no rule fixed, nothing compared.

**What was changed.** The implementer's instructions now show one whole report
as an example and say what each field holds; the agent rules (`AGENTS.md`) name
the form of a check, and that the files listed are the whole change. A test
holds the example against the contract and against the kit's own report check.
The contract and the check were not changed.

**The runs.** The first four runs of an E2 plan in a folder of its own, with a
seed picked by hand so that the four are four tasks: DEMO-202 with `max`,
DEMO-201 with `pro`, DEMO-207 with `ultra`, DEMO-203 with `pro`. Claude Code
2.1.330, the kit at the commit with the change, not dirty. The implementer ran
on sonnet in one run and on opus in three (DEMO-203 is high risk, which `pro`
gives to opus too). All four passed their first gate and pass their hidden
tests. List price USD 4.17; the seven-day quota stood at 51 % afterwards.

| | Before (154 runs) | After (4 runs) |
|---|---|---|
| Valid by the contract | 1 | 4 |
| `checks` in the contract's form | 1 | 4 |
| Checks called passed, held against the gate's record | those of 1 report | all 16, of 4 reports; all agree |
| Task, brief, commit and files right | 153 | 4 |
| A criterion called not verified | 36 | 0 |
| PASS by the report check | 0 | 4 |

So an agent that is shown the form writes it, with both models, and its report
can then be checked whole: four of four, which is not a rate.

**Not intended: no report says "not verified" any more.** Three of the four
tasks are ones where earlier reports did: DEMO-203 in all 14 of its runs in E2
and E3, DEMO-207 in 10 of 14, DEMO-202 in 4 of 14. The eight earlier reports
of DEMO-203 in E3 were read for this. Most of their 20 such entries give the
reason: no scenario of `asdk verify` can show the criterion, because the app is
started without a data file or the criterion is about the README; and they add
that the unit tests pass. The old instructions asked for evidence "such as the
scenario and the evidence sha256". The new example has a criterion that is met
by unit tests. The new report of DEMO-203 calls the same criteria met, on unit
tests and on what the README now says.

So the change of wording most likely moved what agents call "not verified":
before, "not shown on the running application"; now, a passing test is enough
for "met". Three runs cannot show it, and which of the two a person wants to be
told is not decided. It is written here because the change was made to fix the
form of `checks` and did more than that.

One of the four runs wrote a helper script into the machine's own temp folder,
as 14 of the 64 runs of E3 did.

## The task flow, run once with real agents

Not an experiment: two tasks, one run each, on 2026-12-11, to see whether
`asdk flow next --implement` does with a real agent what it does with the
scripted one of the tests ([ADR-0013](adr/0013-task-flow.md), decisions 20 to
26). It answers four things the tests could not, and found one thing nobody had
planned.

**Setup.** A fresh copy of the demo project, the `pro` profile, Claude Code
2.1.330 on Windows. Two tasks of the E1 catalogue, in this order: DEMO-102
(medium risk, a filter on the list) and DEMO-111 (high risk, a refactoring of
the HTTP helpers). Both are known to be solvable. The kit started every agent.
The person's part (one refusal with a reason, one approval, two acceptances)
was played by the session that ran the trial after it had read the change, not
by an independent reviewer.

| | DEMO-102, medium | DEMO-111, high |
|---|---|---|
| Implementer, by the profile | Sonnet, high effort | Opus, high effort |
| Implementer sessions | 1 | 3: the first, one to report again, one for the person's reason |
| Their time | 54 s | 124 s, 33 s, 45 s |
| Their turns | 18 | 33, 7, 11 |
| Their cost at list price | USD 0.15 | USD 0.61, 0.16, 0.18 |
| Actions the session was refused | 0 | 6, 0, 0 |
| Report check | PASS | PASS, PASS, PASS |
| Reviewer sessions (Sonnet) | 1: 13 s, USD 0.06 | 2: 11 s and 12 s, USD 0.06 and 0.07 |
| Sent back by the flow | no | no |
| Refused by the person | no | once, with a reason |
| Outcome | merged, accepted | merged, accepted |

The first task went from an empty branch to the merge in one command and 70
seconds, with nobody in between. The second stopped for the person twice, as
the policy for high risk asks. Seven sessions in all, USD 1.27 at list price,
and the seven-day window of the subscription went from 24 % to 25 %. The tests
of the demo pass on the merged branch (24 of 24).

**What it answered.**

- **`--model` on the command line is the model that runs**, also when the
  agent file names another: the demo's agent file says Sonnet, the profile
  asked for Opus at high risk, and the session ran Opus.
- **The project's hooks fire in such a session.** Every one of the four
  implementer sessions left its start, its prompt, its tool calls and its end
  in the kit's records, under the task.
- **A refused action is reported in both places the kit reads**: a message as
  it happens and a list in the result (`tool_name`, `tool_use_id`,
  `tool_input`). Six of each, counted as six.
- **Told why a person refused, the implementer did that and no more.** The
  reason asked for a class to be moved to a module of its own and re-exported
  where it was; the next commit did exactly that, in 45 seconds. One case.

**What the six refused actions were.** The first session of DEMO-111 wanted to
compare its refactoring with the original: it tried to copy files into the
machine's temp folder and into a folder beside its worktree, and to edit tests
with `sed`. None of these is in what an implementer may do without asking, so
all were refused; it compared another way and finished. Because the report then
passed its check, the flow went on, which is the rule: refused and done is
done.

**Not planned: the kit's own rebase cost an implementer session.** While
DEMO-111 was implemented, DEMO-102 was merged and had changed the same file.
`wt finish` rebased DEMO-111 without a conflict. The id of a change is made of
its diff with the lines around each hunk, those lines were now other lines, so
the id was another one, and the report checked a minute earlier was a report of
"another change". The flow started an implementer only to report again: 33
seconds, USD 0.16, and one of the three sessions the task may have. The
person's refusal took the third; one more reason to go back would have stopped
at the limit. A review counts by the same id and would be lost the same way.
Whether the id should leave those lines out is open.

**Also seen.**

- `asdk doctor` said that no hook records the clone, while the hooks recorded
  everything: it knows the hooks of its own checkout, and the trial's pointed
  at a copy of the kit, as the experiments' do.
- Claude Code kept a transcript of each implementer session in the person's
  own folder for projects (the kit does not pass `--no-session-persistence`
  for an implementer, since a person may want to read or resume it). Nothing
  was written to a memory folder.
- The session listed four built-in plug-ins and no MCP server. Its tools were
  the six the agent file names.

**What it does not show.** Two tasks are two tasks. No gate failed and no
reviewer proved a finding, so being told of a failed gate or of a finding was
not tried with a real agent. Nothing ran out of time, and no session ended
with a permission it needed and did not have. The tasks are small and come
with a catalogue that has a reference solution for each.
