# Roadmap

Each phase starts with a written plan that is confirmed before work begins, and
ends with `npm test` actually run and the result reported.

| Phase | Scope | Status |
|---|---|---|
| P0 | Skeleton, test runner and sandbox, denylist pre-commit hook, CI with gitleaks, `core/` contracts and validator, ADR-0001, [Claude Code behaviour spike](spike/claude-code-behavior.md) | done; CI not yet run |
| P1 | End-to-end slice on DEMO-001: `wt new` → sub-agent implements → G1 → `task verify` → merge to `dev` → `task end` → one scorecard row ([demo](demo.md)) | done |
| P2 | Collector: project registry (worktree-aware, `session set-project`, `project remove`), hook recording incl. `SubagentStart`/`SubagentStop`/`PostToolUseFailure`, `hooks install/uninstall` (byte-exact, [ADR-0003](adr/0003-byte-preserving-settings-edits.md)), `enable/disable`, `health` | done |
| P3 | Collector: task lifecycle CLI (`task update/escalate`, `human start/stop/adjust/status`), lock files ([ADR-0004](adr/0004-lock-files.md)), multi-process contention tests | done |
| P4 | Collector: token usage harvest (`asdk harvest`, `asdk usage`, after `task end`; [ADR-0005](adr/0005-usage-harvest.md)), quota snapshots from flags, JSON or stream-json, plan changes, `asdk quota status` | done |
| P5 | Collector: reports ([metrics](metrics.md), [ADR-0006](adr/0006-efficiency-score.md)), push check, efficiency scorecard, fictional [sample report](../examples/sample-report/); a [real Claude Code run](demo-run.md) of the demo; merge to `main` as v0.1 | done |
| P6a | Governance templates (`AGENTS.md`, `CLAUDE.md`, deny rules) and gates G1–G3 applied to `examples/demo-api`; `references` and `deny-sync` checks; risk paths; merge policy by effective risk ([ADR-0007](adr/0007-risk-and-merge-policy.md)); blocking pre-push check | done |
| P6b | Profiles that pick model, reasoning effort, isolation and verifier count from plan × risk × role ([ADR-0008](adr/0008-plan-profiles.md)); `asdk verify` and a verification skill (launch, health check, drive, evidence, clean-up); repeated mistakes turned into checked rules | done |
| E1 | Experiment while quota is plentiful: 12 small demo tasks run with the `ultra`, `max` and `pro` profiles, comparing first-pass rate, hidden-test results, what a reviewer agent leaves for a person, and tokens per task; results with sample size and limits in [experiments.md](experiments.md). E1a (task catalogue, runner, blind review, analysis), E1b (the 42 runs) and E1c (hidden tests and one reviewer agent on every run's commit, in place of the person's timed review of every run) | done: all 42 changes pass their hidden tests and are accepted by the reviewer with no false alarm, `pro` at about a third of the list cost; no bad change occurred, so E1 does not show the reviewer catching one |
| P8 | Reviewer agents and skill regression, before P7 because human review time is the first bottleneck and P7 waits for E1. P8a: a sterile reviewer run on the exact commit, its verdict recorded as an agent review (only `accept` passes), findings sorted and never applied automatically, and "act on" findings proven by running the reproduction the reviewer gives; P8b: skill regression cases (a clean and a seeded diff each, new fictional features, not the E1 tasks) scored for hits, misses and false alarms | P8a done ([ADR-0009](adr/0009-reviewer-agents.md)); P8b done: the sonnet baseline found all 15 planted defects with no false alarm, and with the kit's scope check all 15 are proven ([results](../skill-regression/results/)) |
| P7 | Orchestration, scoped by E1: planner workflow with one playbook per task type (skipped steps carry a reason), report verification, isolation levels, worktree pool, dispatch guard, `budget status` with tier downgrade on low quota, a local job queue for gates and installs. In four parts, by how much the experiments say about each. P7a: an agent's report checked against the commit. P7b: playbooks, and one dispatch from brief to gate, reviewer and a single send-back. P7c: `budget status`, tier downgrade, the dispatch guard. P7d: worktree pool, overlap warning, job queue, a temp folder per task | P7a done 2026-11-30: `asdk agent-report check` holds a report against the task's worktree and answers PASS, ISSUES or BLOCKED; it decides no merge ([ADR-0010](adr/0010-report-verification.md)). On the 154 kept runs of E1 to E3, one report is valid by the contract (the implementer's instructions give no form for `checks`), one disagrees with its commit, and 37 leave something open themselves ([experiments.md](experiments.md#agent-reports-against-the-commits-measured-afterwards)). The instructions now show one whole report; in four runs made after that all four reports are valid and pass the check, and none says "not verified" any more, which was not intended. P7b to P7d not started |
| E2 | Harder tasks, because E1's were all done right: eight fictional tasks on a larger demo, each with a half-done version that passes the gates and fails hidden tests, run with every profile twice (48 runs), then the hidden tests and one reviewer agent on every run's commit; a pilot of eight runs first, in a folder of its own, never counted ([experiments.md](experiments.md)). E2a: tasks, runner and rules, before any run | Done 2026-11-28: 0 of 48 changes fail their hidden tests; the reviewer did not accept 3, each with a proven fault the hidden tests miss, and accepted 3 with the same kind of fault; one task had a criterion its own solution did not meet, fixed afterwards for later experiments ([results](experiments.md)) |
| E3 | After E2: the E2 tasks with the kit alone and with an external skill pack (pstack first), fetched with the person's consent, loaded for the runs of its arm only and installed nowhere. E3a: a spike before the design. E3b: the runner, the analysis and the rules, before any run. E3c: a pilot of eight runs. E3d: the 64 runs, the hidden tests and the reviewer agent | E3a done 2026-11-29: the pack loads for one run with `--plugin-dir`, starts from its entry command in a headless run, and one E2 task ran through with it ([spike](spike/skill-pack-headless.md)). E3b done 2026-11-29: plans with two arms, a pack named by a descriptor outside the repository, a check of every run's stream, and what counts as a difference fixed before any run ([experiments.md](experiments.md)). E3c done 2026-11-29: eight runs with the pack and `pro`; every run loaded the pack, the kit's `implementer` did the work on the profile's models in all eight, none came near the time limit, and a run cost about what an E2 `pro` run did. The pilot also showed that agents search folders around the pack and, in E2, read the kit's own repository; what was done about that came before E3d: every run has its own copy of the kit without the experiment, a run that reaches the kit's own folder or the other runs is not counted, and the pack lies in a folder of its own; two runs with the real Claude Code showed the changes work (2026-11-30). E3d done 2026-11-30: the 64 runs, all of their arm and none taken out. All 64 changes pass their hidden tests, and by the rules fixed before the runs no difference between the arms is shown on the hidden tests, on cost (with the pack higher in 12 of 16 cells, 13 needed) or on time (8 and 8). The reviewer agent accepted 59 of 64. Found during the runs: in 14 runs the agent wrote helper files into the machine's own temp folder, and two runs met a file another run had left there; both are counted by the rule and reported, with the results both ways |
| P9 | Documentation, ADRs, README, pre-publication checks (full-history scan, action pinning) | |

**Demo-ready line:** after P1 and P5 the kit can be shown end to end (v0.1);
later phases deepen it. From P6 on, the kit records its own development
(dogfooding); only aggregated numbers are published.

## Priorities toward the 3× goal

The efficiency score divides the human estimate without AI by the **human hours**
spent, so the target is less human time per task, not only more tasks at once.
Expected bottlenecks, most important first (to be confirmed by P5 data):

1. **Human review time** – the denominator itself. Clear acceptance criteria in
   the brief, gates and reviewer agents before a human looks, agent reports checked
   against the diff, and risk-based merging (P6, P7, P8).
2. **Subscription quota** – caps volume on ordinary plans; rework spends it twice.
   Model tiers per role, short sterile contexts, `budget status` and the dispatch
   guard (P4, P6, P7).
3. **Merge conflicts** – cause rework. Small tasks split by module, declared paths
   with an overlap warning, frequent rebases (P7).
4. **Local resources** – matter only from about four parallel worktrees. Gates and
   dependency installs share a queue whose slots default from CPU cores and free
   memory and are checked against current load before each job starts; running
   jobs are never preempted (P7, using the P3 locks). Agent concurrency is set by
   quota and the WIP limit, not by CPU: the models run remotely.

## Plans and profiles

The kit is developed on a top-tier plan but must serve ordinary ones (Pro, Max).
Profiles therefore take the plan as an input. Starting points, to be checked by E1:

| Profile | Implementation | Tests and review | Notes |
|---|---|---|---|
| `ultra` | Opus, `xhigh` for design and high risk, `high` otherwise | lighter model, sterile | several independent verifiers on medium risk and above |
| `max` | Opus `high` | lighter model | one verifier, more for high risk |
| `pro` | Sonnet `high`; Opus only for high risk | lightest model | one verifier, fewer parallel tasks |

Token counts per task do not depend on the plan, so E1 on a large plan can
estimate the cost on smaller ones; `asdk quota plan-change` (P4) lets the
reports compare real numbers before and after a plan change.

## Ideas borrowed from other workflows

Reviewed: pstack (Lauren Tan, MIT, in `cursor/plugins`; Cursor first, with a
Claude Code install; first through third-party write-ups, then its public README
and a few of its files on 2026-11-25). The kit stays neutral about skill packs:
ideas are reimplemented here from scratch, and whether a pack helps is measured,
not assumed (E1 and E2 without one, E3 with one).

- Evidence over "the build passed": verify on the real interface and attach the
  output (P6 verification skill).
- A verdict counts only for the exact commit that merges (already the merge rule).
- A mistake that repeats becomes structure: types or a lint rule whose message
  names the fix, then a test, and only last an agent rule; each new check is
  proven against the real past mistake (P6, P8).
- One playbook per task type, copied into the task list; skipped steps keep a
  reason (P7).
- Parallel workers report PASS, ISSUES or BLOCKED (P7).
- Review findings are sorted (act on, consider, noted, dismissed) and never
  applied automatically (P8).
- Keep only the findings a run proves: an "act on" finding carries a
  reproduction that the kit runs; one that does not reproduce drops to
  "consider" (P8).
- Verifier count follows risk: verification is token-intensive (P6, P7).
- Not adopted: automatic merges to `main`. Only `dev` may receive merges
  without a human, and only for low-risk tasks that passed independent checks.

## Decisions so far

- **Tool scope** – Claude Code first, tool-neutral core ([ADR-0001](adr/0001-claude-code-first-tool-neutral-core.md)).
- **Branches** – `main` is released to the git server; `dev` integrates; every task works in its own worktree branched from `dev`.
- **Context isolation** – implementers run as sub-agents with a fresh context; testers and reviewers run `sterile`: a headless run outside the repository with CLAUDE.md, memory, skills, hooks and MCP disabled. A stricter mode that needs an API key is optional.
- **Efficiency score** – the baseline is a human estimate without AI, recorded at task start and never edited. Quality discounts apply: first-pass rate, rework, escalations, and escaped defects (a fix task links back with `--fixes`). Only `Complete` rows are scored, and the estimate's bias is a documented limitation.
- **Parallel work** – a WIP limit, a "waiting for human" time metric, an overlap warning on declared paths, and G2 on the branch rebased onto the latest `dev`.
- **Worktrees** – short slot names under a short, configurable root (Windows path length); dependencies reinstalled only when the lockfile hash changes; local files copied only from an explicit, empty-by-default allowlist; a pool of reusable slots (P7).
- **Dispatch guard** – a Claude Code hook on `PreToolUse` for the `Agent` tool, not an MCP server: it is enforced, costs no tokens and reuses recorded events. A CLI serves queries.
- **Quota data** – headless runs the kit launches record `rate_limit_event` from stream-json automatically; interactive sessions rely on `task snapshot`. See the [spike](spike/claude-code-behavior.md).
- **Headless runs** – launched with a scrubbed environment; `sterile` means `--safe-mode --no-session-persistence --strict-mcp-config` with a restricted tool list, outside the repository.
- **Licence holder** – "agentic-sdlc-kit contributors".
- **CLI** – one entry point, `asdk`, dispatching to the modules.
- **Events** – append-only, state derived from them ([ADR-0002](adr/0002-append-only-events.md)).
- **Worktree layout** – `~/wt/<project>/<TASK-ID>` by default (configurable), branch `<type prefix>/<TASK-ID>-<slug>`.
- **Merging** – rebase onto the latest `dev`, run the gate on the rebased commit, then `merge --no-ff`, only while `dev` is still an ancestor of that commit, so the merged tree is the tree the gate verified.
- **Demo** – `examples/demo-api` is a template; `tools/demo-setup.mjs` creates a separate repository from it and installs the hooks in that repository's local settings, so running the demo never touches `~/.claude`.
- **Hook install** – `asdk hooks install` edits the user settings (`$CLAUDE_CONFIG_DIR/settings.json` or `~/.claude/settings.json`) on their text, records what it added, and backs up before every write; uninstall restores the original bytes ([ADR-0003](adr/0003-byte-preserving-settings-edits.md)). `--scope local` targets a project's `settings.local.json`.
- **Hook command** – an absolute node path (Claude Code's hook PATH may lack node), a 10-second timeout, and a 5-second limit on waiting for the payload. Git Bash runs it on Windows; without Git Bash the PowerShell form is written (not yet tried with Claude Code).
- **Sessions outside projects** – recorded with `project_id: null` so reports can show AI use outside tasks; `"record_unregistered": false` in `config.json` drops them. Paths are never recorded.
- **Usage** – harvested from transcripts into rebuildable `usage/<session>.json` files (core contract `usage`), one count per API response, numbers and names only ([ADR-0005](adr/0005-usage-harvest.md)). `task end` harvests the task's sessions and only warns on failure.
- **Quota** – `asdk quota snapshot|plan-change|status`; a snapshot keeps percentages, reset times and the plan name only. Windows: `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet` (only `seven_day` seen so far) or any similar name. Plan names are free-form (`pro`, `max-5x`, …). A plan change may be backdated, never before the previous one or into the future.
- **Efficiency** – estimate without AI ÷ human hours × a quality factor (−0.1 failed first check, −0.1 per escalation up to −0.3, −0.3 escaped defect, floor 0.5; configurable). The headline divides the quality-weighted estimate of accepted tasks by the human hours of all Complete tasks ([ADR-0006](adr/0006-efficiency-score.md)).
- **Grades** – `Complete` (scored), `Partial` (shown with flags, not in the headline), `Missing` (no score).
- **Push check** – warns by default; with `push_check.block` the pre-push hook refuses a commit without a passing run of the push gate (G3). Push times from the hook, else approximately from the reflog.
- **Risk and merging** – effective risk is the higher of the declared risk and the minimum from `.asdk/risk-paths.json`; `merge_policy` sets the gate and the reviews per risk (low: G1; medium: G2 + one review; high and critical: G2 + an agent and a human review), all on the exact commit merged; the rules are read from the integration branch ([ADR-0007](adr/0007-risk-and-merge-policy.md)).
- **Scope in the merge gate** – `wt finish` refuses a change with a file outside the brief's `scope`, whatever the risk; the brief is the integration branch's copy, so a branch cannot widen its own; only a person's passing review of that exact commit clears it, an agent's does not; no brief on the integration branch means no scope to check; there is no setting for it. Added after E1 so that the E1 runs kept one merge behaviour.
- **Reviews** – `task verify --check review` with `--executor agent|human`, always bound to a commit. Reviewer agents come in P8.
- **Reviewer agents (P8)** – run sterile on a packet outside the repository (brief, criteria, the diff of the exact commit, gate result, evidence summary); as many as the profile's verifiers for the risk; only `accept` records a passing review, `concerns` and `reject` a failing one, which a person must clear; notes in English unless `.asdk/review.json` names another language; regression cases use new fictional features, never the E1 tasks.
- **Agent reports (P7a)** – `asdk agent-report check <ID>` finds the report in the agent's reply and compares it with the contract, the task, the brief on the integration branch, the commit the branch is at, the files it changes, what the kit recorded for that commit, and the brief's criteria; PASS, ISSUES or BLOCKED, with notes for what could not be compared. Nothing is run again. It decides no merge: the gate, the scope check and the reviews do. The event keeps the verdict, counts and kinds, no path or text. A report that is not in the contract's form is an issue; the contract is not bent to the reports seen ([ADR-0010](adr/0010-report-verification.md)). The implementer's instructions gave no form for a `checks` entry, which is why 153 of 154 kept reports are not valid; they now show one whole report as an example, the agent rules name the form, and a test holds the example against the contract and the report check. Open: after that change no report of four runs calls a criterion "not verified", where earlier reports of the same tasks did when no scenario could show it; whether a report should tell the two apart is not decided.
- **Templates** – `AGENTS.md` holds the rules; `CLAUDE.md` is one line, `@AGENTS.md`, because Claude Code reads `AGENTS.md` on its own only without a `CLAUDE.md`. Deny rules use the `Bash(cmd *)` form and are documented as not a security boundary.
- **Profiles** – roles map to tiers and tiers to models per profile, with overrides by risk; the plan comes from `--plan` or the latest plan change; a project replaces whole profiles; `profile apply` writes agent files only when asked; `task start` records the profile; a review count may be `"profile"` (1 without a profile); `health` warns about `CLAUDE_CODE_EFFORT_LEVEL` and `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` ([ADR-0008](adr/0008-plan-profiles.md)).
- **Verification** – `.asdk/verify.json` (protected) says how to start the application; scenarios in `test/scenarios/` (editable by agents) each get a freshly started application; evidence stays in `~/.agentic-metrics/evidence/` with response bodies up to 4 KB (`record_bodies: false` drops them); `--record` adds a `ui` check with the evidence hash, only on a clean tree.
- **Rules from mistakes** – `.asdk/rules.json`; each rule must catch its bad examples and spare its good ones before it counts; exceptions are marked in the code with `asdk-allow`. The kit keeps one rule of its own (no real home directory in tests), derived from a project rule rather than a past mistake.
- **E1** – 12 fictional tasks with hidden tests and reference solutions, proven fair by a test; 36 runs plus 6 repeats with `max`, seeded and interleaved, pilot first; one retry after a failed gate; data in the experiment folder, only aggregated files published; no external skill pack in the first round; E1 repositories use a merge policy where the person's review is the one review every risk level needs, because the runs were made before P8. The review of every run by the person, blind and timed, was dropped on 2026-11-27 after one pilot review: the hidden tests on every run's commit are the answer key, and one reviewer agent, the same for every profile, reviews that commit; a change it does not accept is left for a person, one it accepts with failing hidden tests slips through.
- **E2** – E1 had no wrong change, so it could not show the reviewer catching one an agent made on its own; E2 uses tasks that are hard for a stated reason: each has a half-done version (`naive/`, laid over the reference solution) that a test proves to pass G2, stay in scope, and pass some hidden tests while failing others. Hidden tests assert only what an acceptance criterion or the README contract it points to says. Eight tasks on a base laid over the demo (the demo in `examples/` is unchanged), every profile twice, because a wrong change is a matter of chance. The pilot is a plan of its own (every task once with `pro`), never counted; after it a task changes only for a hidden test without a criterion behind it, a test that is not stable, or a brief with two readings, and never because the agent got it right. The reviewer stays after the fact, as in E1c: sending a held-back change back belongs to P7. A run refused for scope gets the same single retry as one refused by the gate. The skill-pack comparison moves to E3 and uses the E2 tasks, since E1's cannot show a difference.
- **E3** – a skill pack is a Claude Code plug-in in a folder outside the repository, loaded for one session with `--plugin-dir` and never installed; a descriptor its person writes names it (name, version, source, commit, entry command), and the kit's code and tests name no real pack. A pack with hooks or MCP servers is refused, because none was tried. No run of either arm starts while a file of the pack's own settings exists: in the Claude Code folder, or, for a pack written for another tool first, the file its skills name in that tool's folder (`home_files`, added after E3b and before any run, when the second file was seen). The pack's arm differs from the kit's in the folder and in the entry command before each prompt, nothing else; the kit's own sentence follows the entry command, so that the profile still decides the models, and every run records the sub-agents started and the models named so that a run where the pack took over shows. `max` and `pro`, both arms, twice: 64 runs in one seeded order, the kit's arm run again and not taken from E2. A run counts as its arm only when the init event of its stream says so. What counts as a difference is fixed in the analysis code before any run: on the hidden tests, every run of one arm passes in a cell and no run of the other; on cost and time, the sign test over the 16 cells at 5 %. E2 left little room on seven of the eight tasks, so E3 asks whether a pack does harm and what it costs, not whether packs make agents more right. From E3 on every run has a temp folder of its own; E1 and E2 shared the machine's. After the pilot, and before any of the 64 runs: a run's `asdk` and its hooks start a copy of the kit in the run's own folder that holds no test and nothing of the experiment, because in E2 agents followed the command into the kit's own folder, where the hidden tests are; and a run whose stream shows a tool call into the kit's own folder or into the experiment's folder outside its own, or a tool result that names the hidden tests' folder, is not counted, because one run of E2 was shown lines of other runs. Refused calls are left out. The rule is the same for both arms, fixed in the code before the runs, and was not applied to E1 or E2 after the fact.
- **Evidence of effect** – what the kit claims is shown by checks anyone can run again without a person: planted defects found and proven (skill regression), hidden tests on real agent changes, and the number of changes left for a person (E1). A person's review minutes are not the measure: timing them needs the cost the kit is meant to remove, and one person's time on their own tasks cannot be repeated by anyone else. 3× stays the goal the design aims at, not a result the kit reports; no experiment so far compares work with the kit and without it.
- **Dogfooding** – after P6a the kit's own repository is registered and its hooks go into its `.claude/settings.local.json`; data goes to the real `~/.agentic-metrics`.
- **Locks** – one lock file per resource (`tasks`, `config`, `recording`, `claude-settings`); stale only when older than 30 s and its process is gone; give up after 10 s. Hooks take none ([ADR-0004](adr/0004-lock-files.md)).
- **Damaged records** – a damaged line in the manual stream stops task changes and names the file and line; damaged hook lines are only counted.
- **Event order** – streams are merged by time, but each keeps its own line order, because process clocks can disagree by a few milliseconds.
- **Blocked tasks** – `task update --state blocked --waiting-on human|ai|external|quota|other`; a blocked task stays open (verify, escalate, end).
- **Human time** – one timer at a time (`--switch` moves it), activities spec, review, fix, acceptance, other; corrections are separate adjustments and a total never goes below 0; `task end` stops a running timer and flags it; periods over 8 h are flagged.
- **Pausing** – `asdk disable` / `enable` switch recording off and on without touching settings; both are recorded so reports can mark the gap.
