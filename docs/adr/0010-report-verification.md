# ADR-0010: Check an agent's report against the commit, and decide no merge by it

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

An agent that hands work back says what it did: the commit it stopped at, the
files it changed, the checks it ran, and for each acceptance criterion whether
it is met. The `agent-report` contract has said since P0 that these are claims
to be checked, not trusted. No code checked them. The implementer's
instructions ask for the report; nothing read it.

Human review time is the first bottleneck toward the 3× goal. A person who
reads a report should know which of its sentences something stands behind, and
should be shown the ones nothing does.

The runs of E1, E2 and E3 are kept: 154 runs that each left a commit, a stream
and their own records. So how often a report is wrong can be counted before
anything is decided on it.

## Decision

1. **One command, no model.** `asdk agent-report check <ID>` takes the agent's
   reply from a file or from standard input, finds the report in it (the last
   JSON object that names a task and says something a report says), and
   compares it with the task's worktree:

   | In the report | Compared with |
   |---|---|
   | the report as a whole | the `agent-report` contract |
   | `task_id` | the task |
   | `brief_sha256` | the brief on the integration branch, with either kind of line end |
   | `head_sha` | the commit the task branch is at |
   | `changed_files` | the files that commit changes against the integration branch, both ways |
   | `checks` that say `pass` | what the kit recorded for that commit: the steps of its gate runs by kind, and checks recorded outside a gate |
   | `acceptance` | the criteria of the brief: one entry each, and what each says |
   | `status` | `partial`, `blocked` and `failed` are the agent's own words |

2. **Three answers.** PASS: nothing disagrees. ISSUES: something disagrees, or
   the report itself says something is not done (a criterion not met, a
   criterion not verified, a check that did not pass, partial work); each is
   listed. BLOCKED:
   the agent says it could not do the work. What could not be compared is a
   note and changes no answer: a check with no recorded result, no brief on the
   integration branch, a criterion called met with no evidence, uncommitted
   files.

3. **Nothing is run again.** A check reported as passed is held against what
   the kit already recorded for exactly that commit. With no record it is a
   note, not an issue: the gate has not run yet.

4. **The brief is the integration branch's copy**, as for the scope check: a
   branch cannot change the brief it is judged by.

5. **The check decides no merge.** The gate, the scope check and the reviews
   judge the change; this judges the agent's account of it. The answer is
   printed and recorded as an event with the verdict, the counts and the kinds
   of issue. No path, criterion or sentence of the report is kept.

6. **The contract is not bent to the reports seen.** A report that is not in
   the contract's form has the issue `invalid`, and every comparison that can
   still be made is made.

7. **Before `wt finish`.** A rebase there gives the change a new commit, which
   the report cannot name.

## Alternatives considered

- **Refuse the merge on ISSUES.** Not chosen. The change itself is already
  judged by checks that do not rely on the agent's word. On the 154 kept runs
  it would also have refused every merge, for a fault of form the kit's own
  instructions cause (see Consequences).
- **Accept the forms agents wrote**, such as `name` where the contract says
  `check`. Not chosen: reading a sentence to guess which check it means is what
  the contract is there to avoid. The instructions should give the form.
- **Run the claimed checks again.** Not chosen: the gate runs them on the commit
  anyway, and a second run costs time to say the same.
- **Have a model read the report.** Not chosen: everything compared here is
  exact, and a model's reading would itself need checking.
- **Keep the details in the event.** Not chosen: events hold metadata only
  ([ADR-0002](0002-append-only-events.md)).

## Consequences

- Measured on the kept runs, after the fact
  ([experiments.md](../experiments.md#agent-reports-against-the-commits-measured-afterwards)):
  one report of 154 is valid by the contract. The other 153 all have `checks`
  in another form: sentences, or objects with fields of the agent's own. Form
  aside, one report disagrees with its commit (it leaves out files), no report
  names a wrong commit, brief or task, and 37 say themselves that something is
  partial or not verified.
- The implementer's instructions named `checks` and not the form of an entry,
  so every report was ISSUES for its form and claimed checks could not be
  compared with gate results. They now show one whole report, and a test holds
  that example against the contract. In four runs made after the change all
  four reports are valid and pass the check, and all 16 checks they call passed
  agree with the gate's record. Four runs are not a rate.
- The same change most likely moved what agents call "not verified": none of
  the four reports says it, on tasks where earlier reports did. Whether a
  report should tell "met by a test" from "shown on the running application"
  is open.
- A person no longer has to compare the file list and the commit by eye, and
  sees what the agent itself left open before reading the change.
- The dispatch of P7b can act on the three answers.
- A check is compared by kind (`unit`, `integration`, …). A gate without a step
  of that kind leaves a note, whatever the agent ran.
