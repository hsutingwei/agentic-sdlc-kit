# ADR-0011: One command makes a project ready, and adds without overwriting

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

The kit's checks worked on the demo project, which was put together by hand,
file by file. To bring another project to the same state took nine steps by
hand: write the gate settings, the risk paths and the rules file; copy the agent
rules and fill them in; add the line that makes Claude Code read them; copy the
deny rules; register the project in a file in the home folder; install the
hooks; keep the clone's hook settings out of git. Nothing checked afterwards
that the pieces still agreed.

Two faults of that way were found in the kit itself while this was planned:

- **The branch that integrates was in two places.** `wt`, `review` and
  `agent-report` read it from the person's registry, the gate from the gate
  settings. Nothing noticed when they differed.
- **No rule told an agent to work in a task.** A person started every task. A
  project with hooks and no such rule records sessions that belong to nothing.

A project that takes the kit up is seldom empty. It has rules of its own,
permission settings, sometimes a script that already checks things. A tool that
overwrites those is not run twice, and a tool that skips them silently leaves a
project that looks ready and is not.

## Decision

1. **A project says who it is, in its repository.** `.asdk/project.json` holds
   the id, the branch that integrates and the untracked files a new worktree
   gets. The person's registry keeps only where the project is on that machine,
   and any command that runs in the project fills that in. An id is never taken
   from another folder. A project without the file is read as before.

2. **`asdk init` plans, then writes, and adds without overwriting.** A file that
   is not there is written. A file that is there keeps every byte: the agent
   rules get one marked block, in the file's own line ends; the permission
   settings get the deny rules they lack, after their own, by the same
   byte-preserving edit the hook installer uses ([ADR-0003](0003-byte-preserving-settings-edits.md));
   gate and risk settings of the project's own are left, and the output says
   what init did not do because of it. `--dry-run` prints the plan. A second
   run that finds nothing to do writes nothing.

3. **What cannot be told is not guessed.** Init takes a script that
   `package.json` declares, a lock file that is there, a branch that exists. The
   first version reads Node projects. Any other project gets the steps that need
   no tool of its own. What is left for the person is printed as a numbered
   list, the project's own risk paths first.

4. **Three levels.** `record`: the project file, the hooks, and the two sections
   of the rules that keep an agent safe and tell it to work in tasks. `gate`
   (the default): also gates, risk paths, deny rules and the rest of the rules.
   `agents`: also an implementer agent the flow of a task can start
   ([ADR-0013](0013-task-flow.md), decision 21), with the model and effort of
   the person's plan when one is known, and the skill that verifies on the
   running application when the project says how it is started
   (`.asdk/verify.json`); without that file the skill is not added and the
   agent is not told to use it, since it would name a file that is not there.
   A level can be added to the one before it later. An agent or a skill the
   project has keeps every byte.

5. **The facts of a project in its rules are written from its settings.** The
   branch, the steps of each gate, what each risk needs before a merge and the
   paths that raise the risk stand between two markers, in a code block. The
   section of the template that used to repeat the merge policy as a table now
   points at those lines. `asdk doctor` holds the block against a fresh writing
   of it, and `--fix` writes it again. Everything outside the markers is the
   person's.

6. **`asdk doctor` asks whether the project agrees with itself.** Ten checks,
   each `ok`, `warn` or `fail`: the project file and its registration; the
   branch, there and named once; every gate step startable; risk rules that
   match a file; the facts; that Claude Code reads the rules; deny rules; paths
   named in agent instructions; hooks for this clone; tasks open for a week,
   tasks merged and not ended, worktrees left after a merge. Only `fail` makes
   the exit status 1. `--fix` mends what has one right answer and loses
   nothing: the registration, the facts, missing deny rules. `asdk health`
   stays what it was, a check of the machine.

7. **A gate records what it ran.** A gate of a project without tests has
   nothing of the old kinds to record, and the merge policy wants every gate it
   names to record something. A task can now have a `lint` or a `static` check,
   and init gives a gate the strongest kind among its steps.

## Consequences

- From nine steps by hand to one command. What init leaves to the person is
  what it cannot know: which paths of the project are costly to get wrong, what
  an agent has to be told about it, and the commit.
- The rule about tasks is new text that no run with a real agent has tested.
  Whether agents follow it is not known.
- Init reads Node projects. A project of another kind gets gates that check its
  agent configuration and nothing of its own until a person adds steps.
- The facts make an agent rules file longer by a block a machine wrote. Text
  that repeats a setting outside that block can still drift; nothing looks for
  it.
- Hooks go into the clone's own settings, which git does not carry. Every clone
  needs them once, and the doctor says when they are missing.
- The implementer agent is one text for every project. What is particular to
  a project (how its tests are run, what is easy to get wrong) is for a person
  to add, and init says so. The doctor checks that the agent's name is the one
  the flow starts and that the report it shows as an example is one the kit
  accepts; it cannot check that the instructions are good.
- A gate step that is a batch file on Windows had to be made to run for any of
  this to work there; that fix is a commit of its own.
