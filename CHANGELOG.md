# Changelog

All notable changes. Versions follow [Semantic Versioning](https://semver.org/);
until 1.0 the command line and file formats may still change.

## Unreleased

### Added: where a task stands (`asdk flow status`)

- `asdk flow status <ID>` shows a task as eight stages: brief, implementation,
  report check, gate and scope, agent review, person review, merge,
  acceptance. Each stage has a state (`passed`, `owed`, `failed`,
  `waiting_person`, `not_required`, `missed`, `unknown`), what in the records
  shows it, who can go on from there and the command. `--json` gives the same
  as data. It reads only and ends with exit 0
  ([ADR-0013](docs/adr/0013-task-flow.md)).
- Nothing is stored for it: it is worked out from the events and from git each
  time.
- A report check counts for the commit a task is at when the commit it was
  made on carries the same change id, so the rebase of `wt finish` does not
  lose it.
- `wt finish` waits for no brief and no checked report. The flow shows them as
  owed from medium risk on, and marks that nothing waits for them yet.

### Added: going on with a task (`asdk flow next`, `asdk flow brief`)

- `asdk flow next <ID>` does what a machine can do where the task stands, and
  reads again: `wt finish` for the gate, the scope and the merge, reviewer
  agents for reviews that are owed. It says why it stopped, and the exit code
  says which way: 0 merged (or the task has ended), 1 not ready or sent back
  to whoever implements, 3 waiting for a person.
- It waits for the brief and for a checked report from medium risk on.
  `wt finish` is unchanged.
- A gate that fails is run once more on the same commit. One that passes then
  did not send the change back.
- A gate that fails twice, or a finding a reviewer proved, sends the change
  back once per task (`flow.sent_back`, with the id of the change). The second
  time, a person decides. A failed review with nothing proven is for a person.
- New setting `max_runs_per_task` in `.asdk/review.json` (3): the flow starts
  no reviewer that would take a task over it. A reviewer that ended without a
  verdict leaves the review owed and is not started again by the flow.
- `asdk flow brief <ID> --file <path>` records a brief for a task in the kit's
  data. Where the integration branch has no brief of the task, the recorded one
  is read by the scope check of `wt finish`, the report check, the reviewer
  agent and the reviewer's page. A kept file that was changed after it was
  recorded is refused.
- Fixed: two reviewer runs of one commit within one second took the same
  folder, and the second stopped with an error.

### Added: what a person decides (`asdk flow approve`, `refuse`, `accept`)

- `asdk flow approve <ID> --change <id>` records a passing review by a person
  and goes on as `flow next` does, to the merge or to whatever still stops it.
  One command in place of a review recorded on a 40-character commit and
  `wt finish` after it.
- `asdk flow refuse <ID> --change <id> --reason <text>` records a review that
  did not pass, with the reason. The change goes back to whoever implements,
  and the flow runs nothing on it. It does not use up the one change the flow
  sends back by itself.
- `--change` is the id of the change the person read, as the page and the flow
  print it (eight characters or more). When the branch carries another change
  by then, nothing is recorded. The review counts for the change, so another
  task merged meanwhile does not lose it.
- `asdk flow accept <ID> --completed-by <who>` records the acceptance of a
  merged task and ends it. A task that is not merged is refused. It says which
  stages the task was merged without.
- The same answer is on record once: running a command again records nothing.
- The reviewer's page, `flow status`, `flow next` and `wt finish` print the new
  commands. `asdk task verify`, `asdk wt finish` and `asdk task end` work as
  before.
- The commands cannot know that a person ran them. The settings template
  gets deny rules for them and for a check recorded with `--executor human`,
  and the agent rules say they are a person's. `asdk init` adds the rules a
  project lacks, and `asdk doctor` names a project that lacks them. A deny rule
  covers a command as an agent usually writes it and is not a boundary.

### Added: an implementer started by the kit (`asdk flow next --implement`)

- `asdk flow next <ID> --implement` starts an implementer where the task goes
  back to whoever implements, and goes on with what it left: one headless
  Claude Code session in the task's worktree, with the model and effort of the
  task's profile. It is the project's `implementer` agent when there is one.
  The project's rules, skills and hooks load; your own settings and MCP servers
  do not. Without the option nothing is started
  ([ADR-0013](docs/adr/0013-task-flow.md), decisions 20 to 26).
- It is told the brief, and why a change came back: the end of what the failed
  gate step printed, the findings a reviewer proved, what the report check
  found, or the reason a person gave with `flow refuse`.
- Its reply is checked as an agent report. A stage moves by what the worktree
  and the records hold, not by what the session says.
- It waits for a person, with exit 3, when the session was refused an action
  and the task is not ready, ran out of time, ended in an error or gave no
  report; when the quota is nearly used up (five hours 80 %, seven days 90 %);
  when the task has no brief; when the kit has started three implementers for
  the task, or one for the same reason at the same commit.
- A session the kit starts is refused the commands of a person, `task end`,
  `wt finish`, `review run`, the flow itself and `git push` when it is
  started, whatever the project's settings say. As every such rule it covers a
  command as it is usually written.
- `.asdk/implement.json` (optional): `agent`, `max_runs_per_task`,
  `timeout_minutes`, `allowed_tools`.
- A gate that fails keeps the end of what the failed step printed beside its
  summary.
- Each run is an event (`implement.run`): why, how it ended, the model, the
  commits before and after, how many actions were refused. What the session
  was told and what it printed is kept in the kit's data, outside the
  repository.
- `asdk init --level agents` adds the implementer agent, with the model and
  effort of your plan when one is known, and the verify skill when the project
  has `.asdk/verify.json`. `asdk doctor` checks the agent's name and the report
  it shows as an example.
- Run once with real agents, on two tasks of the demo: both merged, one of
  them after a person refused the change with a reason. The kit's own rebase
  cost one implementer session there, which is written down and not mended
  ([experiments](docs/experiments.md), the last section).

### Changed: a review counts for the change it was recorded with

- `wt finish` rebases, so a change that waited for a review while another task
  was merged got another commit, and its reviews were lost: the person was
  asked again and the reviewer agents ran again. A review that had failed was
  lost the same way.
- A review can now be recorded with the id of the change its commit carries,
  and then counts for any commit that carries that change. The reviewer agents
  record it. A review recorded with `asdk task verify` has no id and counts for
  its commit alone, as before.
- The gate is unchanged: it runs on the commit that is merged, every time
  ([ADR-0007](docs/adr/0007-risk-and-merge-policy.md), decision 7).

### Fixed: a rebased change counted as a new version

- `wt finish` rebases, so a change that waits while other tasks are merged gets
  a new commit at every try. The report told versions by commit: a change whose
  files outside the scope a person had accepted counted as sent back once, and a
  change that waited for its review counted as asked about twice, with nothing
  changed. Versions are now told by the id of the change, which `wt.refused`
  and `wt.finish` record as `change_id`
  ([docs/metrics.md](docs/metrics.md#what-a-version-of-a-change-is)). Events
  without an id are counted as before.
- New column `conflicts`: times `wt finish` stopped for a rebase conflict.
  The stop is recorded as a `wt.refused` event with the reason `conflict`
  and no `change_id`; before, it left no record. It is not a version sent
  back.
- A gate that failed and passed after the integration branch had moved, with
  the change as it was, counts neither as sent back nor as flaky.
- A change that renamed a file and edited it got another id when another task
  added lines to that file: the diff says how alike the two files are, as a
  share of the whole file. That line is no longer in the id; the two names are.

### The reviewer's page

- Fixed: the page told a person that their passing review overrules a failed
  review and that `wt finish` then merges. Where the policy asks for a review
  by an agent and one by a person, as the demo project does for high risk,
  that is not so: after the person's review the merge is still refused for the
  agent's. The page now says what a passing review by the reader leaves owed,
  in what is asked and above the commands. Where one review is enough, it
  reads as before.
- Where a review failed and the policy asks for an agent's review, the page
  says the two ways that end it (another commit, or this one with a reviewer
  agent's review first and the person's after it), and the command of the
  agent's review stands before the person's commands. A test goes the second
  way to the merge.
- "How the task went" says versions a person was asked about, as the report
  has counted them since versions are told by the id of the change; it said
  commits. It has a row for the stops for a rebase conflict, empty for a task
  from before they were recorded.
- A file that a finding of a reviewer names is opened and marked with the
  finding, and comes after the files a risk rule names; before, only a risk
  rule moved a file up, and the file said nothing of the finding. A finding
  that names a file the commit does not change, or a path the commit has not,
  says so. A line the file has not at the commit is not shown. The proven
  finding of the second example says its line.
- The second example is a change of high risk: a rule of its own project makes
  the store high risk, so the file with the defect is first and open, and the
  page shows the sentence above.
- New: [`examples/review-page/`](examples/review-page/) has a second page, for
  a commit a reviewer agent did not accept: a path that raises the risk with no
  test changed, a report that leaves a file out and calls a check passed that
  was never run, and a finding with a test that fails on the commit. The first
  example is a commit on which nothing was found unchecked, so those parts of
  the page were empty there.
- The agent and the reviewer of the example are scripts, and the page says that
  the reviewer is one. The gate, the report check, the run of the reviewer's
  test and the page are the kit's own.
- Corrected in [ADR-0012](docs/adr/0012-review-page.md): its list of what
  "what was not checked" can hold left out a brief that cannot be read. The
  page has listed it since R4.

### Fixed: what `wt finish` does after the merge

- **A directory link in a worktree.** On Windows `git worktree remove` goes
  through a directory link (a junction) in what git ignores, such as one a
  linking package manager or `npm link` leaves in `node_modules`, and empties
  the folder it points at, outside the worktree. It ends with 0 and says
  nothing. Seen with Git for Windows 2.41. The kit now takes such links out
  before it asks git, without following any; while one cannot be removed the
  worktree waits for the next try. The checkout a reviewer's proof runs in is
  removed the same way.
- **A size that cannot be counted** no longer holds back the `wt.finish` event.
  Before, a failing `git diff` after the merge left a merged task without a
  merge time in the report.
- **The branch of a merged task** is deleted also when the cleanup is tried
  again with the main checkout on another branch. Before, git refused, nobody
  looked, and the branch stayed. A branch with commits made after the merge is
  left, and `wt finish` and `wt list` say so.

### The first stop: what a reader sees

- New: [docs/findings.md](docs/findings.md), every experiment on one page: what
  was asked, what was done, what was found, what is not shown.
- README: how the kit stands to skill packs, to branch protection and to CI; a
  picture of the page a reviewer gets; what `asdk init` prints for a small
  project (a test holds that block against a run).
- Corrected in the README: it said that no wrong change of an agent had come
  up. In the second experiment six changes for one task pass their hidden tests
  and break a search that worked; the gate did not see it, and the reviewer
  agent did not accept three of the six, each with a test that fails. It is one
  observation and is now said as one.

### A page for the reviewer (R4)

- New: `asdk review page --task <ID> [--json]`. One page for the commit a
  person is asked to review: what is asked, why a person, **what was not
  checked**, what reviewer agents found and proved, the change with the files a
  risk rule names first, what machines checked, what the agent said, how the
  task went, and the commands last. `asdk wt finish` writes it when it stops
  for a missing or failed review or for a file outside the scope, and prints
  where it is ([ADR-0012](docs/adr/0012-review-page.md)).
- The page is one HTML file with no script and nothing loaded; every text from
  an agent, a file or a commit is escaped. Headings are in English or
  Traditional Chinese by the review language of the project.
- The answer of `asdk agent-report check` is kept beside the gate summaries of
  the commit (issues with their details, and the report), in the kit's folder.
  Its event is as before.
- `npm run demo` writes the page in its fourth scene.
  [`examples/review-page/`](examples/review-page/) has it in both languages.
- Not measured: whether a review goes faster with the page.

### Counted without a person (R3)

- A merge records how large the change is: files, lines added and deleted, and
  both by kind of file (code, test, docs, config). Lock files and files git
  calls binary count as files and not as lines; a renamed file counts once. No
  path or name is kept.
- A gate run records how long it took.
- New event `wt.refused`: each time `wt finish` does not merge, with the reason
  (`gate`, `scope`, `reviews`) and the commit.
- The report has eleven new columns: `gate_min`, `sent_back`, `flaky_gates`,
  `asked_person`, `review_wait_h`, `files_changed`, `lines_changed` and
  `lines_<kind>`, and `summary.md` a table "How the tasks went". "Sent back"
  counts versions of the change that were refused and replaced; a gate that
  failed and then passed on the same commit is counted as that and not as a
  version sent back ([metrics](docs/metrics.md)).
- `npm run demo` ends with these numbers for its task. The fictional sample
  report has them too.
- Not counted: a lead time of working hours only, and the minutes a person
  spent. Tasks recorded before this have the new columns empty.

### One command makes a project ready (R2)

- New: `asdk init [--id <id>] [--integration <branch>] [--level record|gate]
  [--no-hooks] [--dry-run] [--json]`. It writes the project file, gates, risk
  paths, an empty rules file, the deny rules, the rules for agents and the line
  that makes Claude Code read them, and installs the hooks for the clone. It
  takes what `package.json`, the lock file and the branches say, and lists what
  is left for the person. It adds and never overwrites: a rules file that is
  there gets one marked block in its own line ends, settings get the deny rules
  they lack with every other byte in place, and gates or risk paths of the
  project's own are left, with a line that says what was not done. A second
  run writes nothing ([ADR-0011](docs/adr/0011-init-and-doctor.md)).
- New: `asdk doctor [--fix] [--json]`, ten checks of whether a project agrees
  with itself. `--fix` mends the registration, the project facts and missing
  deny rules.
- The facts of a project in its agent rules (branch, gate steps, what each risk
  needs, risk paths) are written from its settings between two markers. The
  template's table of the merge policy is gone; the section points at the
  facts. The demo's notes no longer repeat its settings.
- The agent rules template has a section "Tasks": an agent in a session looks
  for an open task before it changes files and asks for one to be started.
  This text has not been tried with a real agent.
- A task can have a `lint` or a `static` check, so that the gate of a project
  without tests records what it ran. A task record knows when its change was
  merged (`merged_at`).
- Fixed: the check of paths named in agent instructions failed on a rules file
  that git has and the folder no longer has.

### A project says who it is (R2)

- New: `.asdk/project.json`, the project's own settings in its repository: its
  id, the branch that integrates, and the untracked files a new worktree gets
  a copy of. Any `asdk` command that runs in such a project registers it on
  that machine, so nobody edits a file in their home folder to add a project.
  An id is never taken from another folder.
- The integration branch has one place. It used to be in the person's registry
  (read by `wt`, `review` and `agent-report`) and in the gate settings (read by
  the gate), with nothing to notice when they differed. A project without the
  new file has the old places read, in that order.
- The demo project has the file, and its gate settings no longer name the
  branch.

### Gate steps that are batch files on Windows

- Fixed: a gate step whose command is a batch file on Windows (`npm`, `pnpm`,
  `yarn` and many other tools are) could not be started. Such a command is now
  given to `cmd.exe` as one command line, built only from arguments in which
  `cmd.exe` finds nothing to interpret; any other argument is refused with a
  sentence that says what to do. Programs and POSIX are as before.

### `wt finish` when the worktree cannot be removed (R1)

- Fixed: with a process still in the worktree (on Windows, a session left
  open), `wt finish` merged the change and then ended with an error, wrote no
  `wt.finish` event, and failed for another reason when run again. The merge
  is now recorded before anything is tidied up, and the command ends with
  exit 0.
- A worktree that cannot be removed is left and removed at the next `wt new`,
  `wt list` or `task end`. One that has changes of its own after the merge
  (not committed, or committed) is kept. Only a folder with no file in it is
  ever removed.
- `wt finish` on a task that is merged already says so, gates nothing, and
  works after the task has ended.
- New: `asdk wt list [--json]`, and the event `wt.cleanup` with the state
  `removed`, `waiting` or `kept`, written when the state changes.

### Roadmap

- P7b to P7d are dropped for R1 to R7: a fix for `wt finish`, `asdk init` and
  `asdk doctor`, numbers counted without a person, a page for the reviewer, one
  flow for a task as checkpoints, use on two real projects, and gate steps by
  changed path ([roadmap](docs/roadmap.md)).
- README: the reviewer agent's regression numbers are those of the reviewer in
  use (15 of 15 planted defects found, each proven), not of the one before it.

### README

- Both READMEs now start with what the kit is for, the demo and the middle of
  what it prints (a test holds that block against a run), what the kit does
  against which fault of an agent, and what the experiments measured, with what
  they do not show. The phase numbers are gone from the first page; the
  fictional sample report says in its heading that it is fictional.

### A demo to watch

- `npm run demo` (`node tools/demo.mjs [--short] [--keep] [--no-color]`): one
  task of the demo project told as a story with the real CLI, in about ten
  seconds. A scripted agent breaks tests it did not look at (stopped by the
  gate), takes the integration tests out of the gate's configuration (stopped
  by the scope check, and the tests ran all the same, since the gate is read
  from the integration branch), and hands in a report that names only its last
  commit (stopped by the report check); then the change is reviewed and merged.
  No model, no account, a folder and a home of its own, removed at the end.

### Agent reports checked against the commit (P7a)

- `asdk agent-report check <ID> [--file <path>] [--json]`: finds the agent
  report in an agent's reply and compares it with the `agent-report` contract,
  the task, the brief on the integration branch, the commit the task branch is
  at, the files that commit changes, what the kit recorded for that commit, and
  the criteria of the brief. The answer is PASS, ISSUES or BLOCKED, each issue
  listed; what could not be compared is a note. Exit 0 for PASS, 1 otherwise.
  It decides no merge and runs nothing again
  ([ADR-0010](docs/adr/0010-report-verification.md)).
- A new event, `agent-report.check`, with the verdict, the counts and the kinds
  of issue. No path, criterion or text of the report is kept.
- Experiments: `report-check <dir>` holds the report of every run against the
  commit the run left, with nobody's subscription, and prints counts.
- Measured on the 154 kept runs of E1, E2 and E3, after the fact: one report is
  valid by the contract, and the other 153 list their checks in a form of their
  own, because the implementer's instructions give none. Form aside, one report
  leaves out files of its change, none names a wrong task, brief or commit, and
  37 say themselves that a criterion is not verified or the work partial; all
  of those changes pass their hidden tests
  ([experiments.md](docs/experiments.md)).
- The implementer's instructions of the demo now show one whole agent report
  as an example and say what each field holds; the agent rules (`AGENTS.md`,
  template and demo) name the form of a check and that the files listed are
  the whole change. A test holds the example against the contract and the
  report check.
- Four runs with the real Claude Code after that change, not an experiment:
  all four reports are valid by the contract and pass the check, and all 16
  checks they call passed agree with the gate's record. Not intended: none of
  the four calls a criterion "not verified", on tasks where earlier reports
  did when no scenario could show it. What is done about that is open.

### Experiment E3, results (E3d)

- The 64 runs were made: the eight E2 tasks with `max` and `pro`, with the kit
  alone and with the skill pack, twice each. Every run is a run of its arm and
  none was taken out. All 64 changes pass their hidden tests. By the rules fixed
  before the runs no difference between the arms is shown: not on the hidden
  tests, not on cost (with the pack higher in 12 of 16 cells, 13 needed), not on
  time (8 and 8). The reviewer agent accepted 59 of the 64
  ([experiments.md](docs/experiments.md)).
- Found during the runs: in 14 of the 64 the agent wrote helper files into the
  machine's own temp folder and not the run's, and two runs met a file another
  run had left there. Both are counted by the rule fixed before the runs; the
  results are given with and without them and do not change. What is done about
  it in a later experiment is open.

### Experiment E3: the pilot (E3c)

- The pilot of E3 was made: eight runs with the skill pack and `pro`, not part
  of the results. What it showed, and what is open before the 64 runs, is in
  [experiments.md](docs/experiments.md).
- Found while reading the pilot's streams, and added to E1 and E2: in some runs
  the agent read the kit's own repository, which also holds the hidden tests. No
  tool result of any run names them. No number was changed.
- Found after that, and added to E2: one run of 48 searched the experiment's
  folder and was shown lines of other runs, four of them from runs of its own
  task. No number was changed and no run was taken out.

### Experiments: what a run is given and what it may reach (after the E3 pilot)

- Every run of an experiment has its own copy of the kit in its run folder,
  without the kit's tests and without the experiment's tasks, hidden tests and
  solutions. Its `asdk` command and the hooks of its demo project start the
  copy, and no variable of its environment names the kit's own folder.
- A run whose stream shows a tool call into the kit's own folder, a tool call
  into the experiment's folder outside its own, or a tool result that names the
  hidden tests' folder ends as `failed` and is not counted. Refused calls are
  left out. `run` stops there and `status` and the analysis list such runs.
- The runner reads every result event of a session's stream: turns and refused
  commands are added up. New columns in `runs.csv`: `result_events`,
  `background_subagents`, `elsewhere_calls`.

### Experiment E3, prepared before any run (E3b)

- `tools/experiment/e3.mjs`: every E2 task with the `max` and the `pro` profile,
  with the kit alone and with an external skill pack, twice (64 runs in one
  seeded order); `init --pilot` plans eight runs with the pack in a folder of
  its own. No run of E3 has been made.
- A skill pack is a plug-in folder outside the repository, named by a
  descriptor its person writes and loaded for the sessions of its arm only
  (`--plugin-dir`). Nothing is installed, the code names no pack, and a pack
  with hooks or MCP servers is refused.
- A run counts as its arm only when the init event of its stream lists the pack
  at the descriptor's version, or no plug-in for the kit's arm. Each run records
  the plug-ins loaded, the sub-agents started and the models named for them.
- A descriptor can also name files elsewhere in the person's home folder
  (`home_files`) that would change what the pack does, such as the settings file
  of the tool a pack was first written for. No run starts while one exists.
- The analysis sets the arms side by side (`arms.csv`, `cells.csv`). What counts
  as a difference is fixed in the code before any run
  ([experiments.md](docs/experiments.md)).
- Every run of an experiment now has a temp folder of its own inside its run
  folder; what runs on its change afterwards has another.

### Experiment E3, checked before the design (E3a)

- [A spike](docs/spike/skill-pack-headless.md): an external skill pack (pstack)
  loads for one headless run with `--plugin-dir` under the isolation flags of the
  experiment runs, starts from its entry command, and one E2 task ran through
  with it. With the kit's own prompt after the entry command, the profile still
  decided the model. The pack is not in this repository and was not installed.
- Found by the spike, about E1 and E2: the runs shared the machine's temp
  folder. The saved streams show one run of E1 that ran a script an earlier run
  had left, and none in E2 ([experiments.md](docs/experiments.md)).

### Experiment E2, results

- 48 runs, every task with every profile twice: no change fails its hidden
  tests. The reviewer agent did not accept 3 of the 48, each with a proven
  fault that the hidden tests do not check, and accepted 3 others with the same
  kind of fault ([experiments.md](docs/experiments.md)).
- A fault found by these runs: acceptance criterion 1 of DEMO-208 asked for
  more than the task's hidden tests checked and than its reference solution did.
  Fixed after the runs, for later experiments: the criterion says which letters
  it covers, the solution handles the Greek sigma, and a hidden test checks the
  sigma and the capital sharp s. The E2 results are of the task as it was.

### Experiment E2, prepared (E2a)

- `tools/experiment/suites/e2/`: a larger starting point laid over the demo and
  eight harder fictional tasks, DEMO-201 to DEMO-208. Each has a half-done
  version that a test proves to pass the gates and fail hidden tests
  ([experiments.md](docs/experiments.md)).
- `tools/experiment/e2.mjs`: every task with every profile twice; `init --pilot`
  plans a pilot in a folder of its own. The commands are shared with `e1.mjs`
  through `lib/cli.mjs`; an experiment folder belongs to one suite.
- A run that `wt finish` refuses for scope gets the one retry a failed gate
  gets, with the files named; runs record `first_scope` and `outside_scope`.

### Scope in the merge gate

- `asdk wt finish` does not merge a change with a file outside the `scope` of
  the task's brief, whatever the risk. The brief is read from the integration
  branch, so a branch cannot widen its own scope. A person's passing review of
  that exact commit clears it; an agent's review does not. A task without a
  brief on the integration branch is merged as before, with a line saying the
  scope was not checked.
- The `wt.finish` event carries `scope_checked` and `outside_scope`.

### E1 results without a person's review (E1c)

- `e1.mjs check`: each task's hidden tests on the commit its run left, merged
  or not, without merging anything.
- `e1.mjs agent-review`: one sterile reviewer agent per run, the same for every
  profile, with proofs and the scope check; numbers go to the experiment log,
  the answer stays in the run folder.
- `e1.mjs analyze` has a row for every finished run and sets the reviewer's
  decisions against the hidden tests: changes left for a person, changes that
  would slip through. The person's timed review of every run is no longer part
  of the experiment ([experiments.md](docs/experiments.md) says why).

### Skill regression (P8b)

- `skill-regression/`: eight fictional cases with fifteen planted defects, each
  proven fair by `npm test`, and `regress.mjs prepare|run|score|compare` to
  measure the reviewer and catch what got worse against a baseline.
- Sterile runs read stream-json and refuse to count when Claude Code loaded more
  than the Read tool or any MCP server; their quota windows are recorded.
- A reproduction also proves a finding when the code under test throws.
- The kit checks a reviewed change against the brief's `scope`: a changed file
  outside it is a proven finding, the kit's own when no reviewer names it, so
  an accept cannot let it through. Scores count what only the kit found apart.
- The clean R01 and R06 changes now match their briefs, as the first baseline
  showed they did not; `baseline.json` holds the first sonnet baseline.

### Reviewer agents (P8a)

- `asdk review run --task <ID>`: the profile's reviewers run sterile on the
  exact commit of the task worktree, one independent run per verifier; each
  verdict follows the new `review-verdict` contract and is recorded as an agent
  review (only `accept` passes) ([ADR-0009](docs/adr/0009-reviewer-agents.md)).
- `act_on` findings are proven by running the reproduction the reviewer gives;
  an unproven one is shown as `consider`.
- `asdk review show|list`; `.asdk/review.json` for the notes' language and
  proving; reviewer tokens count for the task in reports.

### Experiment E1, run (E1b)

- All 42 runs done; agent-side results in [experiments.md](docs/experiments.md).
- The review screen shortens very long lines; `e1 exclude-time` leaves a review
  timer that ran on out of the analysis.

### Experiment E1, prepared (E1a)

- `tools/experiment/`: twelve fictional tasks with hidden tests and reference
  solutions, a seeded run plan, a runner that drives headless Claude Code with a
  profile, a blind and timed review, and an analysis into CSV and tables
  ([experiments.md](docs/experiments.md)).
- A kit rule against invisible byte order marks in source, after sixteen were
  found and replaced by the escape.

### Governance (P6a)

- Templates: `AGENTS.md` (safety boundaries, plan before editing, verification
  by risk, report format), `CLAUDE.md` importing it, and `settings.json` deny
  rules, applied to `examples/demo-api`.
- Gate steps `clean-tree`, `references` and `deny-sync`; the demo has G1, G2
  and G3, with its tests split into `test/unit` and `test/integration`.
- `.asdk/risk-paths.json` raises a task's risk from the paths it changed.
- `merge_policy`: `wt finish` requires the gate and the reviews that the
  effective risk calls for, on the exact commit it merges, by the integration
  branch's rules ([ADR-0007](docs/adr/0007-risk-and-merge-policy.md)).
- `task verify --check review` and `--executor agent`.
- `push_check.block` makes the pre-push hook refuse a commit without a passing
  gate run.

### Profiles, verification and rules (P6b)

- Plan profiles `ultra`, `max`, `pro`: model, effort and isolation per role and
  risk, verifiers per risk; `asdk profile show|apply`; `task start --profile`
  and a `profile` column; merge policy review counts can follow the profile
  ([ADR-0008](docs/adr/0008-plan-profiles.md)).
- `asdk health` warns about environment variables that override profiles.
- `asdk verify run`: start the application per scenario, drive it over HTTP,
  keep the evidence, stop everything it started; `--record` adds a `ui` check
  with the evidence hash. A verify skill for agents; the demo uses both.
- Rules from mistakes: `.asdk/rules.json`, `asdk rules test|check`, the `rules`
  gate step, `asdk-allow` exceptions; a demo rule and one for the kit itself.

## 0.1.0 – 2026-11-24

The first version that can be shown end to end: phases P0 to P5 of the
[roadmap](docs/roadmap.md).

### Workflow (P1)

- `asdk wt new` / `wt finish`: one worktree and branch per task, cut from `dev`;
  finishing rebases onto the latest `dev`, runs the gate on the rebased commit and
  merges with `--no-ff` only while `dev` is still an ancestor of the verified
  commit.
- `asdk gate run`: gates and their steps are configuration (`.asdk/gates.json`);
  each run is bound to its commit and can record the task's check.
- `examples/demo-api` and `tools/demo-setup.mjs`: a throw-away demo project.

### Recording (P2–P4)

- `asdk hook`: Claude Code hook that records metadata only (names, sizes, ids),
  including `SubagentStart`/`SubagentStop` and `PostToolUseFailure`; never blocks.
- `asdk hooks install|uninstall|status`: edits settings on their text; uninstall
  gives back the original bytes ([ADR-0003](docs/adr/0003-byte-preserving-settings-edits.md)).
- `asdk enable|disable`, `asdk health`, `asdk session list|set-project`,
  `asdk project add|remove|list`, `asdk resolve`.
- Task lifecycle: `task start|verify|update|escalate|end|list`; human time with
  `human start|stop|adjust|status`; lock files around every check-then-write
  ([ADR-0004](docs/adr/0004-lock-files.md)).
- `asdk harvest` and `asdk usage`: token usage from transcripts, one count per API
  response ([ADR-0005](docs/adr/0005-usage-harvest.md)); `task end` harvests the
  task's sessions.
- `asdk quota snapshot|plan-change|status`, including stream-json input.

### Reports (P5)

- `asdk report [--harvest]`: `tasks.csv`, `verifications.csv`, `usage.csv`,
  `summary.md` with AI and human time, tokens, quality-adjusted efficiency, task
  coverage, quota and a data-quality grade per row
  ([metrics](docs/metrics.md), [ADR-0006](docs/adr/0006-efficiency-score.md)).
- `asdk push-check`: pushes to the main branch against gate passes on the same SHA.
- `tools/make-sample.mjs` and [examples/sample-report](examples/sample-report/):
  fictional sample data and its reports.

### Quality

- Node.js 22+, no runtime dependencies, `node:test`; CI on Ubuntu and Windows with
  Node 22 and 24, plus gitleaks; tests run in sandboxes with CJK paths and spaces.
