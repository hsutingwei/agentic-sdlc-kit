# Spike: an external skill pack in a headless run (E3a)

- **Date:** 2026-11-29
- **Claude Code:** 2.1.330, native install, Windows 10; subscription login
- **Pack:** pstack 0.15.48 (Lauren Tan, MIT), the copy generated for Claude Code
  in `harness/pstack/claude-code` of `cursor/plugins`, at commit `b7b93c36be9b`.
  It was fetched into the experiment folder with the person's consent. It is not
  copied into this repository and was not installed into the person's Claude
  Code settings.
- **Method:** four headless runs with a scrubbed environment. Two with `haiku`
  that only answer one word, with and without the pack. One of the pack's entry
  skill on a throw-away project, with the flags and the allowed tools of an
  experiment run. One E2 task (DEMO-206, `pro`) through the E2 runner in a
  throw-away folder, with a stand-in for `claude` that adds the pack's folder
  and puts the pack's entry command before the prompt. Together about USD 2.0
  at list price; the seven-day quota went from 36 % to 37 %.

Everything below was observed in these runs unless marked *not tested*. Each
point is from one run. The spike shows that an experiment can be run, not what
it will find.

## Findings and what they mean for E3

### 1. The pack is text and scripts; nothing runs when it is loaded

540 files: 59 skills, 2 agents, a guide. No hooks, no MCP servers and no settings
files. Some skills ship scripts (shell, TypeScript, `.mjs`) that a skill may ask
the agent to run; the allowed tools of a run (`Bash(node:*)`) would let the
`.mjs` ones run. None was run in the spike.

**E3:** a pack is named by a descriptor in the experiment folder with its source,
commit and version, and whether it has hooks or MCP servers. The kit's code names
no pack.

### 2. `--plugin-dir` loads the pack under the isolation flags of the runs

With `--setting-sources project,local --strict-mcp-config` and
`--plugin-dir <folder>`, the init event of the stream lists the pack in
`plugins` (name, `source: pstack@inline`, version), 59 more skills and slash
commands, and the agents `pstack:poteto-agent` and `pstack:comment-sicko`. The
list of tools and of MCP servers (none) is the same as without the flag. Without
the flag none of the pack is there.

**E3:** the pack is loaded for one run by this flag. Nothing is installed. A run
of the pack's arm counts only when its init event lists the pack with the
version of the descriptor.

### 3. The entry skill starts only from a slash command, and that works with `-p`

`poteto-mode` has `disable-model-invocation: true`, so the model never starts it
by itself. With `/pstack:poteto-mode <task>` as the prompt of `-p` it started:
the first reply restated the goal, and the session read the pack's note for
Claude Code, a playbook and several principle skills with the Read tool, by
their paths in the pack's folder, outside the project. The Skill tool was not
used.

**E3:** the pack's arm puts the entry command before the prompt. The allowed
tools need no change for the pack to be read.

### 4. The wording of the prompt decides who picks the model

On the throw-away project, with only a task in the prompt, the session started
one `pstack:poteto-agent` and passed `model: opus` and `effort: medium` itself:
the pack's choice, whatever the profile says.

In the E2 run the prompt was the kit's own sentence ("Use the implementer
sub-agent to implement the brief …") after the entry command. The session
started the kit's `implementer` and passed no model, so the agent file that the
profile had written decided. It told that sub-agent to read the pack's
`worker.md` first, read the brief itself, and after the sub-agent's report ran
the gate and checked the report's claims. No agent of the pack was started.

**E3:** the pack's arm keeps the kit's sentence unchanged after the entry
command. The two arms then differ in the flag and the entry command only, and
the profile still decides the models. Each run records the kinds of sub-agents
started and the models used, so that a run where the pack took over shows.

### 5. Steps the pack could not do did not stop a run

No run tried to open a pull request, made a worktree or waited for a person. One
step that belongs to another plug-in was skipped with a line in the reply.
Refused by the allowed tools: shell commands made of several parts, `npm test`,
and PowerShell (seven refusals in the small run, six in the E2 task). The agents
went on with `node --test` and `asdk`. The runs ended by themselves after 111 s
and 340 s; the limit of an experiment run is 20 minutes.

**E3:** the allowed tools, the time limit and the retry stay as in E2, the same
for both arms. A run that reaches the limit counts as failed.

### 6. One E2 task with the pack ran through

DEMO-206 with `pro`: the first gate passed, nothing was outside the scope, the
seven hidden tests passed; 340 s, USD 1.31, one sub-agent. That is 13 to 15 %
less time than E2's two `pro` runs of this task and the same cost within 2 %.
One run shows no difference between the arms; it shows that the runner, the
gate, the scope check and the hidden tests work with the pack loaded.

### 7. The pack's model file in the person's settings: *not tested*

The pack's set-up skill writes `~/.claude/rules/pstack-models.md`, which changes
the models the pack picks. Whether a run with `--setting-sources project,local`
reads that folder was not tested: the folder does not exist on this machine, and
making it would change the person's real settings.

**E3:** the set-up skill is never run. Every run records whether that file
exists, and the runs are not started while it does.

**Added after E3b, before any run of E3.** The spike missed a second file. The
pack was written for another tool first, and three of its skills name the file
its set-up writes for that tool, `~/.cursor/rules/pstack-models.mdc`, in their
own text. The pack's note for Claude Code says to use the file above instead,
but a session can read files outside the project (finding 3), so it could read
the other one. That file does not exist on this machine either, and whether a
session would read it was *not tested*. A descriptor can now name such a file
(`home_files`), and no run starts while it exists.

### 8. Not about the pack: agents write helper files into the shared temp folder

In the E2 task of the spike the sub-agent wrote two scripts into a folder named
after the task in the machine's temp directory, outside the repository. The
folder already held files from an E2 run of the day before. The spike's run did
not read them.

The scope check looks at the repository only, and `Write` is an allowed tool, so
nothing refuses this. The saved streams of the earlier experiments were searched
for folders of the temp directory named in tool calls:

| Experiment | Runs | Runs that name a temp folder | Names used by more than one run |
|---|---|---|---|
| E1 | 42 | 8 | 1 |
| E2 pilot | 8 | 4 | 0 |
| E2 | 48 | 22 | 4 |

For the five shared names, every call of the later runs was read:

- E2: no later run read or ran a file that an earlier run had left. In three
  cases every call was refused before anything was written. In the fourth, one
  run's attempt to write a script was refused because an earlier run's file of
  that name was there; the run did not name the folder again.
- E1: one run ran a probe script that an earlier run of the same task had left,
  once. The script failed, and the run did not name the folder again.

The search sees only paths written out in a tool call, not a file that a script
of the agent makes in the temp directory by itself.

**Kit and E3:** every run gets a temp directory of its own inside its run
folder. This is reported as a limit of E1 and E2 in
[experiments.md](../experiments.md).

## Open questions for E3

- How often a run with the pack reaches the time limit, and what a run costs:
  the pilot answers this.
- Whether the pack takes over the choice of model on other tasks than the one
  tried (finding 4 is one run).
- The init event names a memory folder under the person's Claude Code folder,
  one per project path. Each run has a path of its own, so runs do not share
  it; whether a run writes there was not checked.
