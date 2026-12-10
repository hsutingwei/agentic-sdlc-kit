# Agent rules

These rules apply to every AI coding agent working in this repository, in an
interactive session or as a sub-agent. Project-specific notes are at the end.

## Safety boundaries

- Never print, copy or commit credentials: passwords, tokens, keys, connection
  strings, `.env` files. If you come across one, say where without repeating it.
- Stop and ask before anything destructive or hard to undo: SQL that drops,
  truncates or deletes without a narrow `WHERE`, schema migrations, `rm -r`,
  `git reset --hard`, `git clean`, force pushes, rewriting history.
- Never overwrite or revert changes that are not part of your task. If a file
  you need has someone else's uncommitted changes, stop and say so.
- Never push. Pushing to the shared server is a human step after the release gate.
- Never weaken a check to make it pass: do not edit gates, risk rules,
  permissions or tests written for an acceptance criterion unless the task says so.

## Tasks

Work that changes files belongs to a task, so that what was done, checked and
accepted can be told apart afterwards.

- **Interactive session:** before you change files, run `asdk task list`. If no
  open task covers what you were asked to do, ask the human for a task id, a type
  and a risk, and start it with `asdk task start`. A question, or reading code,
  needs no task.
- **Sub-agent with a task brief:** the task is the one the brief names. Do not
  start another.
- Do not end a task. `asdk task end` is the human's step, after they have
  accepted the result.
- Do not answer for the human. `asdk flow approve`, `asdk flow refuse` and
  `asdk flow accept` record what a person decided, and so does a check recorded
  with `--executor human`. When the flow waits for a person, say so and stop.

## Plan before editing

- **Interactive session:** before changing files, list what you will change
  (files, behaviour, risks) and wait for the human to confirm. A request that
  already says exactly what to do, such as running a sub-agent on a named brief,
  is that confirmation.
- **Sub-agent with a task brief:** the brief is the confirmed plan. Change only
  files matching `scope.allowed_paths`, never `scope.forbidden_paths`. If the task
  cannot be done inside those paths, stop and report `blocked` with the reason.

## Verification by risk

The effective risk is the higher of the risk the task declared and the minimum
that the changed paths call for (`.asdk/risk-paths.json`). It is never lowered.
Every verdict counts only for the exact commit that is merged.

What a change needs before it is merged into the integration branch, by its
effective risk, is in the project facts below (the lines that begin with
`merge`): which gate has to pass, and how many reviews by an agent or a person.
`.asdk/gates.json` (`merge_policy`) is the authority. Acceptance is always
recorded by a human.

## Reporting

Finish with a report in the `agent-report` format: task id, the SHA-256 of the
brief, your role, status (`completed`, `partial`, `blocked` or `failed`), the
commit you stopped at, the files you changed, one entry per acceptance criterion
(`met`, `not_met` or `not_verified`, with short evidence) and the checks you ran.

- A check is an entry with `check` and `result`, and the `command` you ran.
  `check` is one of `lint`, `build`, `unit`, `integration`, `ui`, `static`;
  `result` is `pass`, `fail`, `error` or `not_run`. A sentence is not an entry.
- Use the fields of the format and no others. What has no field of its own goes
  into the summary.
- The files you changed are the whole change against the base branch, not the
  last commit.
- Claim a check passed only if you ran it in this session on that commit.
- Evidence is output you saw (a test summary, a response body), not "it should work".
- Say what you did not do or could not verify.

<!-- asdk:facts:start -->
## Project facts

This section is written from the settings of the project (the .asdk folder) by
`asdk init` and `asdk doctor --fix`. Change the settings, not this text.

```text
project         demo-api
integration     dev (the branch that asdk wt finish merges into)
gate G1         syntax check, rules from mistakes, unit tests
gate G2         syntax check, rules from mistakes, agent references, deny rules in sync, unit tests, integration tests
gate G3         clean tree, syntax check, rules from mistakes, agent references, deny rules in sync, unit tests, integration tests
merge low       gate G1
merge medium    gate G2, as many reviews by an agent or a person as the task's profile sets (1 without a profile)
merge high      gate G2, 1 review by an agent and 1 review by a person
merge critical  gate G2, 1 review by an agent and 1 review by a person
risk medium     src/server.mjs (public HTTP contract)
risk medium     package.json, package-lock.json (dependencies and scripts)
risk high       .asdk/**, .claude/**, AGENTS.md, CLAUDE.md (gates, risk rules, agent rules and permissions)
verify          scenarios in test/scenarios (asdk verify run)
```
<!-- asdk:facts:end -->

## Project notes

- demo-api is a fictional todo-list REST API on `node:http`, with no dependencies.
- Start it with `npm start` (port 3000, or `PORT`). Unit tests of the store are in
  `test/unit/`, HTTP tests in `test/integration/`; `npm test` runs both.
- Run a gate with `asdk gate run <name>`; run `G3` before pushing.
- Verify on the running API with `.claude/skills/verify/SKILL.md`.
  `.asdk/rules.json` lists mistakes not to repeat.
- Task briefs are in `briefs/`; the implementer sub-agent is `.claude/agents/implementer.md`.
