# Metrics

What `asdk report` measures, how, and what it cannot measure. Every number comes
from recorded events and harvested usage; nothing is estimated to fill a gap.
An example built from fictional data is in
[examples/sample-report](../examples/sample-report/).

## Per task (`tasks.csv`)

| Column | Definition |
|---|---|
| `profile` | Plan profile the task was started with (`task start --profile`, or taken from the current plan). Empty when no plan was known. |
| `lead_time_h` | `task start` to `task end`, wall-clock hours. Empty while the task is open. |
| `ai_h` | Hours an agent was working on the task: turns (prompt to `Stop`) and sub-agents (`SubagentStart` to `SubagentStop`) of the sessions that recorded events of the task, merged so overlapping time counts once, and clipped to the task window. A turn crossing the window's edge is cut, not dropped. |
| `human_h` | Hours a person recorded with `asdk human start/stop`, plus adjustments. One timer runs at a time. |
| `human_<activity>_h` | The same, per activity: `spec`, `review`, `fix`, `acceptance`, `other`. |
| `waiting_human_h` | Hours the task was blocked with `--waiting-on human`, inside the task window. |
| `blocked_h` | Hours blocked for any reason. |
| `estimate_h` | The estimate **without AI**, recorded once at `task start` and never edited. |
| `efficiency_raw` | `estimate_h / human_h` for accepted tasks; 0 for rejected and abandoned ones. |
| `quality` | Quality factor, see below. |
| `efficiency` | `efficiency_raw × quality`. |
| `verifications` | Checks recorded (gates and humans). |
| `first_pass` | Whether the first recorded check passed. |
| `escalations` | `task escalate` records: takeover, repeated failure, risk decision. |
| `escaped_defects` | Later tasks that name this one with `--fixes`. |
| `gate_runs`, `sessions`, `subagents` | Counts. |
| `gate_min` | Minutes the task's gates ran, all runs together. Empty when a run from before durations were recorded is among them. |
| `sent_back` | Versions of the change that `wt finish` refused and that were replaced: the gate failed, a file was outside the scope, or a review failed. A version whose gate failed and then passed with nothing changed is not one, and neither is a stop for a conflict. What a version is: see below. |
| `flaky_gates` | Times a gate failed and then passed on the same commit. A gate that failed, and passed after the integration branch had moved with the change as it was, is not counted here and not as sent back: the kit cannot tell an unstable test from a fault another task repaired. |
| `conflicts` | Times `wt finish` stopped because the rebase onto the integration branch hit conflicts. Nothing was judged then, so it is not a version sent back. Empty for a task from before conflicts were recorded. |
| `asked_person` | Versions of the change for which `wt finish` found a review missing. A version counts once however often `wt finish` was run on it. |
| `review_wait_h` | From the first time a review of a version was found missing to the review a person recorded on it. Waiting and reading are in it together: the kit cannot tell them apart. |
| `files_changed`, `lines_changed` | The merged change against the integration branch: files, and lines added plus lines deleted. Lock files and files git calls binary count as files and not as lines. A renamed file counts once. |
| `lines_code`, `lines_test`, `lines_docs`, `lines_config` | The same lines by kind of file. The kind is told by the file's path and name, by rules that are the same for every project: a file in a folder of tests or named like a test is a test, text files are docs, settings and dot files are config, everything else is code. A project that keeps its tests elsewhere has them counted as code. |
| `input_tokens` … `cache_read_tokens` | Tokens of the task's sessions with a timestamp inside the task window, from harvested usage (one count per API response). |
| `data_quality`, `flags` | See below. |

### What a version of a change is

`wt finish` rebases a branch onto the integration branch before it gates it. A
change that waits while other tasks are merged is therefore another commit at
every try, and it is still the change it was. `sent_back`, `asked_person` and
`review_wait_h` are counted by version, and a version is told by the id of the
change: a hash of its diff against the integration branch, without the blob
ids, without where in a file a hunk is, and without how alike git finds a
renamed file and the file it was. A `wt.finish` event carries it as
`change_id`, and so does a `wt.refused` event, but for one: a stop for a rebase
conflict has none, because the change could not be put on the integration
branch and nothing of it was judged. When the id cannot be made, the event is
written without it.

- Two commits are one version when they add and delete the same lines in the
  same surroundings. A file the integration branch changed elsewhere does not
  alter the id. A line changed right next to the change does: such a version
  counts as another, as every version did before ids were recorded.
- A renamed file is in the id by its two names and by the lines changed in it.
  When another task changes the file so much that git no longer reads a rename,
  the diff is a file deleted and a file added, and the id is another.
- An event from before ids were recorded has none, and its commit stands for
  it. A task that was under way when the kit was updated, or when the way the
  id is made was changed, can have one version counted twice.
- A review recorded with the id of its change counts for that change, at
  whatever commit a rebase gives it; the reviewer agents and the flow's
  commands of a person record it so
  ([ADR-0007](adr/0007-risk-and-merge-policy.md), decision 7). One recorded
  with `task verify` carries no id and counts for its commit only: after a
  rebase `wt finish` asks again, and `asked_person` counts that as one version
  asked about.
- Not told apart: a version that was replaced because the check was wrong and
  not the change. It counts as sent back.

## Quality factor and efficiency ([ADR-0006](adr/0006-efficiency-score.md))

```
quality = 1
        - 0.1  if the first check failed (rework)
        - 0.1  per escalation, at most 0.3
        - 0.3  if a later task fixes an escaped defect (--fixes)
        never below 0.5
```

The weights can be changed in `~/.agentic-metrics/config.json` under `scoring`
(`not_first_pass`, `per_escalation`, `escalation_cap`, `escaped_defect`,
`floor`, each from 0 to 1).

**Headline efficiency** in `summary.md`:

```
Σ (estimate_h × quality) of accepted Complete tasks
──────────────────────────────────────────────────
Σ human_h of all Complete tasks (accepted, rejected, abandoned)
```

Rejected and abandoned work costs its hours and earns nothing, so the headline
cannot be raised by leaving failures out. Deferred and open tasks are not scored.

## Data quality

| Grade | Meaning | Flags |
|---|---|---|
| `Complete` | Every input was recorded. Only these count in the headline. | none |
| `Partial` | A score is shown, but something is doubtful. | `no_verification`, `no_ai_activity`, `unpaired_turns`, `concurrent_sessions`, `usage_not_harvested`, `usage_unreadable_records`, `long_human_session`, `human_timer_auto_stopped`, `unpaired_human_stop`, `overlapping_human_timer`, `clock_went_back`, `duplicate_task_start`, `duplicate_task_end`, `unexpected_block`, `unexpected_resume` |
| `Missing` | No score is possible. | `open_task`, `deferred`, `no_estimate`, `no_human_time`, `open_human_timer`, `no_task_start` |

`summary.md` explains every flag it uses and lists the tasks that carry it.

## Other reports

- **`verifications.csv`** – one row per check: task, time, check, result,
  executor, gate, commit. Checks are `build`, `unit`, `integration`, `ui`,
  `review` and `acceptance`; executors are `script`, `agent` and `human`. A review
  is always bound to a commit, and acceptance is always recorded by a human.
  `evidence` is the SHA-256 of the evidence file of an `asdk verify run --record`;
  the file itself stays in `~/.agentic-metrics/evidence/`.
- **`usage.csv`** – tokens per task and model, plus `(outside tasks)` per model.
- **Task coverage** (`summary.md`) – share of output tokens of all harvested
  sessions that fell inside a task window. Output tokens are used because they
  reflect work done; cache reads, which dominate raw counts, would hide it.
- **Push check** (`asdk push-check`) – each first-parent commit of the main
  branch as `pass`, `after_push`, `failed` or `missing` against the configured
  gate's runs on that SHA. Push times come from the pre-push hook, or
  approximately (whole seconds, time of the local update) from the reflog.

## Privacy

Only metadata is recorded: event and tool names, sizes, counts, ids, times. No
prompt text, file contents, tool output or paths. Strings listed in
`config.json` under `privacy.mask` are replaced with `[masked]` in every report
file, case-insensitively.

## What is not measured

- **The estimate is a human guess.** People tend to over- or under-estimate the
  work without AI; the score inherits that bias. It is recorded before the work
  and never edited, which removes hindsight but not optimism.
- **Human time is only what was timed.** Thinking about a task away from the
  keyboard, or time not entered, is missing. Adjustments help but rely on memory.
- **AI time comes from hooks.** Sessions without the hooks, and sub-agents a
  session in the main checkout sends into a task worktree, are not tied to the
  task (its events carry no task id). Run Claude Code inside the task worktree.
- **Tokens need transcripts.** Sessions whose transcripts were deleted cannot be
  harvested (`usage_not_harvested`). Headless runs with `--no-session-persistence`
  leave none; the kit will take their usage from the JSON result (P7).
- **Quota is sampled.** Snapshots are as fresh as the last `quota snapshot`.
- **Quality is coarse.** First pass, escalations and escaped defects are signals,
  not a review of the code. A defect found without a `--fixes` task is invisible.
- **Clocks.** Processes can disagree by milliseconds; derivations tolerate that
  (ADR-0004) but nothing finer is meaningful.
