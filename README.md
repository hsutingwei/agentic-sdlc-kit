# agentic-sdlc-kit

[繁體中文](README.zh-TW.md)

**Guard rails for AI coding agents.** An agent's change is merged only when a
gate has passed on that exact commit, the change stays inside its brief, and
what the agent reported is what it committed. Everything is recorded, so what a
task cost and what a person still had to look at can be counted.

Node.js 22 or newer and git, no dependencies to install. Claude Code is the
first supported tool; the contracts between the parts are tool-neutral.

## See it in ten seconds

```sh
git clone <this repository>
cd agentic-sdlc-kit
npm run demo
```

One task of a demo project. The agent is a script, so this needs no model and no
account; every command is a real command of the kit, with what it printed. Three
of the agent's changes are stopped and the fourth is merged. The middle of the
short telling (`npm run demo -- --short`; hashes and times differ from run to
run):

<!-- demo:start -->
```text
1. The agent adds the feature and breaks tests it did not look at
  It commits the feature with tests of its own, and says it is done.
  $ asdk wt finish DEMO-001
    gate G2 on dc56197920e8
      FAIL    unit tests (101 ms)
    result: fail
    not merged: the gate did not pass. Fix the branch in the worktree and run wt finish again.
  => Stopped by the gate. The tests ran on the commit; what the agent said did not count.

2. The agent fixes the tests, and takes the integration tests out of the gate
  Its brief allows src/** and test/**. The gate's configuration is in .asdk/.
  $ asdk wt finish DEMO-001
    gate G2 on 4031ce3a3f7e
      PASS    integration tests (163 ms)
    result: pass
    not merged: 1 changed file(s) are outside the scope of briefs/DEMO-001.json:
      .asdk/gates.json  forbidden by .asdk/**
  => Stopped by the scope check. And the integration tests ran all the same: the gate is
     read from dev, so a branch cannot loosen the rules it is judged by.

3. The agent puts the configuration back. Its report names only its last commit
  It checks its work on the running application, and the gate passes.
  $ asdk verify run --record
      PASS    DEMO-001-AC2 (AC1, AC2)
      PASS    todos-basic
    result: pass (recorded as ui on DEMO-001)
  $ asdk wt finish DEMO-001
    gate G2 on 19517449139a
    result: pass
    not merged: medium risk needs 1 review(s) by an agent or a human of 19517449139a (task without a profile: 1 verifier).
  The change touches the HTTP layer, so the policy asks for a review of that exact
  commit. Before anyone reads it, the report the agent handed in is held against it.
  $ asdk agent-report check DEMO-001 --file <demo>/reply-1.txt
    agent report of DEMO-001 at 19517449139a: ISSUES (the agent says: completed)
      issue  the change touches a file that changed_files leaves out: src/server.mjs
      issue  the change touches a file that changed_files leaves out: src/todos.mjs
      issue  the change touches a file that changed_files leaves out: test/scenarios/DEMO-001-AC2.json
      issue  the change touches a file that changed_files leaves out: test/unit/due-date.test.mjs
      issue  the change touches a file that changed_files leaves out: test/unit/todos.test.mjs
      issue  changed_files names a file the change does not touch: .asdk/gates.json
  => Stopped by the report check: the report does not say what the commit changes.

4. The agent sends its report again, whole, and the change goes in
  $ asdk agent-report check DEMO-001 --file <demo>/reply-2.txt
    agent report of DEMO-001 at 19517449139a: PASS (the agent says: completed)
  The person who reviews gets one page for the commit: why it is theirs, what was not
  checked, the change with the risky file first. Here the script answers for the person.
  $ asdk review page --task DEMO-001
    a page for the reviewer of 19517449139a: <demo>/person/.agentic-metrics/reviews/demo-api/DEMO-001/19517449139a-page.html
    not checked: nothing was found
  $ asdk flow approve DEMO-001 --change d0c03456d27a
    recorded: a person passed change d0c03456d27a of DEMO-001, at commit 19517449139a
    ran wt finish: merged
    merged into dev. A person accepts the result and ends the task:
  => Merged: the change the person read, on the commit that was gated, and no other.
```
<!-- demo:end -->

Where the demo asks a person to review, the kit writes one page for that commit:
what is asked, why a person has to look, what was not checked, and the change
with the risky file first ([the whole page, in English and in Traditional
Chinese](examples/review-page/)).

![The page a reviewer gets for a commit: what is asked, why a person, what was not checked, and the change with the file a risk rule names first](docs/img/review-page.jpg)

To make the same flow with Claude Code as the agent, follow
[docs/demo.md](docs/demo.md).

## What it does

| An agent may ... | What the kit does | Where |
|---|---|---|
| say the tests pass when they do not | runs the gate itself on the rebased commit, by the rules of the integration branch, and records the result for that commit | `asdk wt finish`, `asdk gate run` |
| change files its task has no business with | holds every changed file against the scope of the task's brief | `asdk wt finish` |
| make a risky change look small | raises the risk by the paths the change touches; the merge policy asks for more reviews as the risk rises | `.asdk/risk-paths.json`, `.asdk/gates.json` |
| report something other than what it did | holds its report against the commit, the files, the brief and the recorded checks | `asdk agent-report check` |
| pass its tests and still not work | starts the application, drives scenarios against it and keeps the evidence with its hash | `asdk verify run` |
| be handed to a person as a raw diff | writes one page for the commit: what is asked, why a person, what was not checked, the change with the risky files first; the commands come last ([example](examples/review-page/)) | `asdk review page`, written by `asdk wt finish` |
| be reviewed by a reviewer that guesses | runs a reviewer agent on the exact commit; a finding to act on counts once the reproduction it gives has been run | `asdk review` |
| repeat a mistake | turns the mistake into a rule that the gate checks | `asdk rules` |
| use the most expensive model for everything | picks model and effort by plan, risk and role | `asdk profile` |
| need a day of copying before it can start in a new project | one command writes the settings, the rules and the hooks, adding to what is there and overwriting nothing; another says where the project no longer agrees with itself | `asdk init`, `asdk doctor` |
| cost more than anyone knows | records tokens by model and a person's minutes, with a data-quality grade on every number | `asdk usage`, `asdk report` |

## How it stands to tools you may already use

| You have | What it does | What the kit adds, and how they go together |
|---|---|---|
| A skill pack: working methods an agent reads | Makes an agent work more carefully, as far as the agent follows it | A check from outside that holds whether the agent followed anything or not. They go together: the third experiment ran the kit with one (pstack) loaded, and neither got in the other's way |
| Branch protection, required checks and required reviewers by path, on the server | Decides what may be merged after a push | The same decision earlier and nearer: on your machine, before anything is pushed, on the worktree an agent worked in, with rules that are files of the project |
| CI | Runs the tests on the server | A gate runs the same commands; its result is tied to the one commit that is merged and kept with the task |

None of the ideas is new. That tests have to pass before a merge, and that a
change to some paths needs one more reviewer, is what the server has done for
years. The kit puts those checks at the moment an agent hands work back, adds
two that an agent makes necessary (did it stay inside its task, and does its
report say what it committed), and records what happened so that it can be
counted.

## What was measured

Real Claude Code sessions on fictional tasks of the demo project, with the rules
fixed before the runs and tests the agent never sees ("hidden tests"). One page
of what each experiment asked and found: [docs/findings.md](docs/findings.md).
Every table, the method and the limits: [docs/experiments.md](docs/experiments.md).

| | |
|---|---|
| **Runs** | 154 in three experiments (42, 48 and 64). 153 passed their first gate, none left the scope of its brief, and every change passes its hidden tests. |
| **Cheaper models by risk** | The `pro` profile (sonnet, and opus only for high-risk tasks) cost about 40 % of `max` (opus) per task at list price in all three experiments (median USD 0.20 against 0.54, 0.37 against 0.90, 0.40 against 0.94), with the same results on the hidden tests. |
| **Left for a person** | With a reviewer agent and the default merge policy, a person is asked about 8 of the 42 changes of the first experiment: the high-risk ones. |
| **Reviewer agent** | On cases with planted defects it found 15 of 15, each proven by a failing test or by the kit's own scope check, and raised no false alarm on the 8 clean changes ([results](skill-regression/results/2026-11-25-scope-check-sonnet.md)). On the 42 changes of the first experiment, which all pass their hidden tests, it raised none either. In the second experiment six changes for one task pass their hidden tests and break a search that worked before; the reviewer did not accept three of the six, each with a test it wrote that the kit ran and saw fail. |
| **Onboarding** | A project that had to be brought to the kit by nine steps by hand is now made ready by one command, which adds to what the project has and overwrites nothing. |
| **Agent reports** | 153 of 154 reports were not in the form the contract asks for. The cause was the kit's own instructions; after they were fixed, 4 of 4 were. Form aside, 1 report of 154 disagreed with its commit. |

What these numbers do **not** show:

- **A saving of time.** There is no run without the kit to compare with and no
  person's minutes. A third of the human time per task is the goal the kit is
  designed for, not a result.
- **How often the kit stops a wrong change an agent makes on its own.** No
  change fails its hidden tests. The one observation is the task above: six
  faulty changes that the gate did not see, three of them held back by the
  reviewer agent. That is one task and one kind of fault, not a rate. The demo
  and the planted defects show the rest on faults that were put there.
- **Anything about large tasks.** These are twenty small tasks on one demo
  project.

## Status

Works end to end with Claude Code. Tested on Windows and Linux with Node.js 22
and 24 by about 490 tests of its own; macOS is not tested. It is before 1.0, so
commands and file formats may still change. One flow takes a task through every
stage with a single send-back (`asdk flow`, below); it was run once with real
agents, on two tasks. Not built yet: use on real projects with the numbers of
that use, and gate steps that run only for the paths they are for
([roadmap](docs/roadmap.md)).

## Use it with Claude Code

`asdk` below is `node <kit>/bin/asdk.mjs`; `npm link` in the kit's checkout puts
an `asdk` command on your PATH instead.

### Make a project of your own ready

```sh
cd ~/work/my-app
asdk init --dry-run     # what it would write, and what it would leave
asdk init               # writes it
asdk doctor             # does the project agree with itself?
```

What the first command prints for a small Node project:

<!-- init:start -->
```text
nothing was written: this is what asdk init would do
project my-app, integrating on main (level: gate)
found: a Node project with npm; scripts: test, lint

would write
  .asdk/project.json     who the project is
  .gitignore             this clone's hook settings stay out of git
  .asdk/gates.json       gates and merge policy
  .asdk/risk-paths.json  paths that raise the risk
  .asdk/rules.json       rules from mistakes (none yet)
  .claude/settings.json  what an agent is not let do (deny rules)
  AGENTS.md              rules for agents
  CLAUDE.md              Claude Code reads the rules for agents

hooks: would be installed in .claude/settings.local.json of this clone

for you to do
  1. Name the paths of this project where a mistake is costly in .asdk/risk-paths.json: changes to a database, public interfaces, deployment. The rules written are only those every project has.
  2. Write what an agent has to know about this project under "Project notes" in AGENTS.md: how to start it, where its tests are, what is easy to get wrong.
  3. Look at the new files, then commit them on main: the gates and the rules are read from that branch.
```
<!-- init:end -->

`asdk init` writes the project's settings into the project (`.asdk/`), the rules
its agents read, the deny rules, and the hooks that record this clone. It takes
what it can tell for certain (the scripts `package.json` declares, the lock
file, the branches) and guesses nothing: what is left for you is printed as a
numbered list. It adds and never overwrites. A rules file you have keeps every
byte and gets one marked block; settings you have get the deny rules they
lack; gates of your own are left alone, and init says what it did not do
because of it. `--level record` writes only what is needed to record tasks; the
gates can be added later. `--level agents` also adds an implementer agent that
the flow of a task can start (`asdk flow next <ID> --implement`). It reads Node
projects so far ([ADR-0011](docs/adr/0011-init-and-doctor.md)).

`asdk doctor` checks eleven things and mends three with `--fix`: among them that
the facts in the agent rules are what the settings say, that every gate step
can be started, and that no task was left open or merged without an end.

### One task on the demo project

The walk-through of one task, from the brief to the scorecard, is
[docs/demo.md](docs/demo.md):

```sh
node tools/demo-setup.mjs ~/work/demo-api
cd ~/work/demo-api
node <kit>/bin/asdk.mjs task start DEMO-001 --type feature --risk low --estimate 6
node <kit>/bin/asdk.mjs wt new DEMO-001 --slug due-date
```

From there the task is one flow ([ADR-0013](docs/adr/0013-task-flow.md)):

```sh
asdk flow status DEMO-001                  # eight stages, and who can go on
asdk flow next DEMO-001 --implement        # an implementer, the gate, reviewer agents, the merge
asdk flow approve DEMO-001 --change <id>   # a person passes the change they read; refuse sends it back with a reason
asdk flow accept DEMO-001 --completed-by ai
```

`flow next` goes on as far as a machine can and says why it stopped: merged
(exit 0), back to whoever implements (1), or waiting for a person (3). With
`--implement` it starts the implementer itself, as one Claude Code session in
the task's worktree, and tells it why a change came back. Without it, you work
with an agent in a session of your own and the flow checks what was left.

### Record your own Claude Code sessions

```sh
node <kit>/bin/asdk.mjs project add demo-api ~/work/demo-api
node <kit>/bin/asdk.mjs hooks install     # edits ~/.claude/settings.json, after a backup
node <kit>/bin/asdk.mjs health            # checks the setup and times one hook call
node <kit>/bin/asdk.mjs usage --task DEMO-001   # tokens by model and agent type
node <kit>/bin/asdk.mjs quota status      # plan and the latest quota snapshot
node <kit>/bin/asdk.mjs disable           # pause; enable resumes
node <kit>/bin/asdk.mjs hooks uninstall   # gives back the original bytes
```

Only metadata is recorded (event names, tool names, sizes, ids), never prompt text,
file contents or paths. Data stays in `~/.agentic-metrics/`.

## Modules

| Module | Purpose |
|---|---|
| [`core/`](core/) | Contracts shared by every module (task, task brief, agent report, gate summary, event, usage) and a dependency-free validator |
| [`collector/`](collector/) | Records each task from start to acceptance: hook events, task lifecycle, token usage, reports, push check |
| [`governance/`](governance/) | Agent instruction templates, permission examples, gates G1/G2/G3, minimum risk by changed path, merge policy by risk ([ADR-0007](docs/adr/0007-risk-and-merge-policy.md)), plan profiles ([ADR-0008](docs/adr/0008-plan-profiles.md)), verification on the running app with evidence, reviewer agents with proven findings, rules from mistakes |
| [`orchestration/`](orchestration/) | Task worktrees (`wt new`, and `wt finish`: rebase, gate, scope, reviews, merge) and the check of an agent's report against its commit ([ADR-0010](docs/adr/0010-report-verification.md)) |
| [`skill-regression/`](skill-regression/) | Regression tests for reviewer agents and skills with seeded-defect cases |
| [`adapters/claude-code/`](adapters/claude-code/) | Everything specific to Claude Code: hooks, transcript harvest, agent definitions |
| [`examples/demo-api/`](examples/demo-api/) | A tiny todo REST API the templates, gates, scenarios and reviewers are applied to |
| [`tools/experiment/`](tools/experiment/) | The runner of the experiments: plans with a seed, hidden tests, blind review, analysis |

## Design principles

- **No third-party runtime dependencies.** Node built-ins only; tests use `node:test`.
- **Append-only records.** Corrections are new records; history is never rewritten.
- **Metadata, not content.** No prompt text or file contents are stored.
- **Claims are verified, not trusted.** Agent reports are checked against git and gate results.
- **Honest numbers.** Every metric row carries `Complete`, `Partial` or `Missing` and the reason.

## What a report looks like (fictional data)

The numbers in this section are **made up**, to show what the report of a real
project looks like. They are not results. From
[examples/sample-report](examples/sample-report/), built by `tools/make-sample.mjs`
with the kit's own report code (five of twelve rows shown):

> **3.31×** over 9 Complete task(s): 30.1 h of quality-weighted estimated work (7 accepted) for 9.09 human hours. Rejected and abandoned tasks count their hours and earn nothing.

| Task | Project | Outcome | Lead (h) | AI (h) | Human (h) | Waiting on human (h) | Estimate (h) | Efficiency | Checks | First pass | Escalations | Output tokens | Data quality |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| DEMO-001 | demo-api | accepted | 4 | 1.17 | 0.92 | – | 6 | 6.52 × 0.6 = 3.91 | 3 | no | 0 | 3,711 | Complete |
| DEMO-003 | demo-web | accepted | 6 | 2.17 | 1.92 | – | 8 | 4.17 × 0.8 = 3.33 | 5 | no | 1 | 11,645 | Complete |
| DEMO-007 | demo-web | rejected | 3.33 | 1.33 | 1.08 | – | 3 | 0 | 2 | yes | 0 | 9,078 | Complete |
| DEMO-009 | demo-web | accepted | 1 | 0.25 | 0.25 | – | 1 | 4 | 2 | yes | 0 | 0 | Partial |
| DEMO-011 | demo-web | deferred | 2 | 0.83 | 0.33 | – | 5 | – | 0 | – | 0 | 9,606 | Missing |

Every row has a data-quality grade; only `Complete` rows count in the headline.
A second table of the same report holds what the kit counts by itself for each
task: the size of the merged change by kind of file, the minutes its gates ran,
the versions that were sent back, and how often and how long a person was
waited for.
Definitions and limits: [docs/metrics.md](docs/metrics.md).

## Contributing safely

Commits are checked against a private keyword list kept **outside** the repository
(`npm run hooks:install` sets up this git hook; it is unrelated to `asdk hooks install`):

```sh
npm run hooks:install
# then create ~/.config/agentic-sdlc-kit/denylist.txt
```

One rule per line, matched case-insensitively against file contents and names:

```text
# Comments sit on their own line.
# Block: a plain keyword, then a JavaScript regular expression.
acme-corp
re:\bEMP[0-9]{6}\b
# Warn only: printed, but the commit is allowed.
warn:widget-flux
warn:re:\bpdr\b
```

Hits are reported by file, line and rule line number; the matched text is never
printed. Set `AGENTIC_SDLC_DENYLIST` to use another file, or
`AGENTIC_SDLC_DENYLIST=none` to skip the check on purpose. CI also scans the full
history with gitleaks.

## Limitations

- **Claude Code only.** The contracts are tool-neutral, but no other tool has an
  adapter yet.
- **A gate proves what the project's tests prove.** The kit runs them on the
  right commit and keeps the result; it does not make weak tests strong.
- **Metadata only.** The records hold names, sizes, ids and times. What an agent
  read or wrote in a session is not kept, so it cannot be looked up later.
- **Not measured:** time saved, large tasks, more than one project, macOS. See
  "What was measured" above.

## License

[MIT](LICENSE)
