# governance

Templates and gates that set what an agent may do and what must be proven
before its work is accepted.

- **P1:** `asdk gate run <GATE> [--task ID] [--record]` reads gates from the project's `.asdk/gates.json` (steps are argv arrays or built-ins), writes a `gate-summary`, and can record the result on the task.
- **P6a (done):**
  - [`templates/`](templates/): `AGENTS.md` (safety boundaries, plan before editing, verification by risk, the report format), `CLAUDE.md` importing it, and `settings.json` with permission deny rules, with why deny rules are not a security boundary.
  - Built-in steps: `syntax-check`, `clean-tree` (no uncommitted or untracked files), `references` (paths named in agent instructions exist), `deny-sync` (nested `.claude/settings.json` files repeat the root deny rules).
  - `.asdk/risk-paths.json`: minimum risk by changed path; the gate records declared, path minimum and effective risk.
  - `merge_policy` in `.asdk/gates.json`: per effective risk, the gate and the reviews (`any`, `agent`, `human`) that `wt finish` requires: the gate on the exact commit it merges, the reviews of that commit or of the change it carries. Rules are read from the integration branch ([ADR-0007](../docs/adr/0007-risk-and-merge-policy.md)).
  - Scope: whatever the risk, `wt finish` refuses a change with a file outside the `scope` of `briefs/<TASK-ID>.json` as the integration branch has it ([`gate/brief.mjs`](gate/brief.mjs), [`gate/scope.mjs`](gate/scope.mjs)); only a person's passing review of that commit clears it.
  - `push_check.block`: the pre-push hook refuses a commit without a passing run of the push gate.
  - `examples/demo-api` uses all of it: G1 (syntax, unit), G2 (adds the agent checks and integration tests), G3 (clean tree, then G2).
- **P6b (done):**
  - [`profiles/`](profiles/): plan profiles (`ultra`, `max`, `pro`) giving each role a tier, model, effort and isolation, overridable by risk, and verifiers per risk. `asdk profile show` (also `--format claude-args` for headless runs) and `asdk profile apply`, which writes `model` and `effort` into `.claude/agents/*.md`. A project adds plans or replaces profiles in `.asdk/profiles.json` ([ADR-0008](../docs/adr/0008-plan-profiles.md)). A merge policy review count may be `"profile"`.
  - [`verify/`](verify/): `asdk verify run [--record]` starts the application as `.asdk/verify.json` says, once per scenario in `test/scenarios/`, drives it over HTTP, stops it with everything it started, and keeps the evidence (requests, responses, last output) with its SHA-256; `--record` adds a `ui` check on the exact commit. [`templates/skills/verify/`](templates/skills/verify/SKILL.md) tells agents to write one scenario per acceptance criterion and report the evidence.
  - Rules from mistakes: `.asdk/rules.json` (pattern, a message that says how to fix it, origin, bad and good examples), `asdk rules test|check` and the `rules` gate step; `asdk-allow: <id>` marks a deliberate exception.
- **R4 (done):**
  - [`review/page.mjs`](review/page.mjs): `asdk review page --task <ID> [--json]` writes one page for the commit a person is asked to review, and `asdk wt finish` writes it when it stops for a person. In order: what is asked, why a person, what was not checked, findings of reviewer agents with their proofs, the change with the files a risk rule names first, what machines checked, what the agent said, how the task went, the commands. One HTML file with no script and nothing loaded, every text escaped, in English or Traditional Chinese by `.asdk/review.json` ([ADR-0012](../docs/adr/0012-review-page.md), [example](../examples/review-page/)).
- **R2 (done):**
  - [`init/`](init/): `asdk init [--id <id>] [--integration <branch>] [--level record|gate] [--no-hooks] [--dry-run] [--json]` makes a project ready in one command and adds without overwriting; `asdk doctor [--fix] [--json]` checks that the project agrees with itself ([ADR-0011](../docs/adr/0011-init-and-doctor.md)).
  - `.asdk/project.json` is the project's own: its id, the branch that integrates, the untracked files a new worktree gets. A command that runs in the project registers it on that machine.
  - The facts of a project in `AGENTS.md` (branch, gate steps, what each risk needs, risk paths) are written from the settings, between `<!-- asdk:facts:start -->` and `<!-- asdk:facts:end -->`. The template has a section that tells an agent to work in tasks.
  - A gate step whose command is a batch file on Windows (`npm`, `pnpm`, `yarn`) runs; a task can have a `lint` or a `static` check, for the gates of a project without tests.
- **P8a (done):**
  - [`review/`](review/): `asdk review run --task <ID>` runs the profile's reviewer agents sterile on a packet outside the repository (brief from the commit, diff, changed files, recorded checks), checks each verdict against `review-verdict` and the brief, proves `act_on` findings by running their `node:test` reproduction in a throw-away checkout, checks the changed files against the brief's `scope` (a file outside it is a proven finding, the kit's own if no reviewer names it; [`gate/scope.mjs`](gate/scope.mjs)), and records `task verify --check review --executor agent` on the exact commit (only `accept` passes). `asdk review show|list`. `.asdk/review.json` sets the language and proving ([ADR-0009](../docs/adr/0009-reviewer-agents.md)).
