# Governance templates

`asdk init` puts these into a project, adding to what the project has and
overwriting nothing ([ADR-0011](../../docs/adr/0011-init-and-doctor.md)). They
can also be copied by hand; then fill in the project notes.

| File | Goes to | Purpose |
|---|---|---|
| `AGENTS.md` | repository root | Rules for any coding agent: safety boundaries, plan before editing, verification by risk, the report format. Tool-neutral. |
| `CLAUDE.md` | repository root | One line, `@AGENTS.md`. Claude Code reads `AGENTS.md` on its own only when there is no `CLAUDE.md`, so the import makes it load in every case. |
| `settings.json` | `.claude/settings.json` | Claude Code permission deny rules: pushing, hard resets, reading secrets, editing gates and permissions, answering for a person in the flow of a task. |
| `agents/implementer.md` | `.claude/agents/implementer.md` | The implementer the flow of a task starts (`asdk flow next --implement`): how it works from a brief, and the report it replies with. Written by `asdk init --level agents`, which leaves out the step between the `asdk:verify` marks when the project has no `.asdk/verify.json`. |
| `skills/verify/SKILL.md` | `.claude/skills/verify/SKILL.md` | How an agent verifies on the running application. Added by `asdk init --level agents` only when the project has `.asdk/verify.json`. |

`examples/demo-api` uses the first three, and has an implementer agent and a
verify skill of its own.

## Deny rules are not a security boundary

A deny rule matches how a command is written, not what it does.
`Bash(rm -rf *)` stops `rm -rf build`, but not `rm -r -f build`, a script that
deletes files, or `node -e` doing the same. The rules catch an agent's honest
mistakes and make intent visible; they do not contain an agent that tries to get
around them. Real limits come from where the agent runs: a worktree, an account
without push rights, a sandbox, and the gates before anything is merged.

The same holds for the commands of a person (`asdk flow approve`, `refuse`,
`accept`, and a check recorded with `--executor human`): the rules stop them as
an agent usually writes them. They do not stop `npx asdk flow approve`, the
kit started with `node`, or `--executor=human`, and the kit's records cannot
tell who ran a command.

A session the kit starts as an implementer is refused these commands when it
is started, whatever the project's settings say, and `task end`, `wt finish`,
`review run` and `git push` with them. That is the same kind of rule, with the
same limits.

Two more things to know:

- Claude Code combines deny lists from every settings file that applies, and a
  deny anywhere cannot be allowed elsewhere.
- A shared `.claude/settings.json` is read from the directory Claude Code starts
  in, with no fallback to the parent. A subdirectory with its own
  `.claude/settings.json` therefore replaces the root rules when a session starts
  there. The `deny-sync` gate step checks that every such file repeats the root's
  deny rules.

`Read(**/.env.*)` also hides `.env.example`; drop it if agents need to read the
example file.
