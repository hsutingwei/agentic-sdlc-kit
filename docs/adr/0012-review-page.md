# ADR-0012: A page for the person who is asked to review

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

The kit decides which commits a person has to look at: in the first experiment,
8 of 42. For those it printed a commit and a command, and the person read a raw
diff. Fewer commits to review is one half of less review time; the other half is
that each review goes faster, and nothing was done for that half.

Everything a reviewer needs was in the kit's records already, in five places:
why the risk is what it is, what the gate ran, what the running application
did, what a reviewer agent found and proved, and what the agent's own report
says. One thing was not kept: the answer of the report check, of which only the
verdict and the counts were recorded ([ADR-0010](0010-report-verification.md)).

## Decision

1. **One page per commit, written when a person is asked.** `asdk wt finish`
   writes it when it stops for a missing review, a failed review, or a file
   outside the scope, and prints where it is. `asdk review page --task <ID>`
   writes it again. A page that cannot be written stops nothing.

2. **The order is the order of a decision.** What is asked; why a person; what
   was not checked; findings of reviewer agents, proven ones first; the change;
   what machines checked; what the agent said; how the task went; the commands.
   What the agent says of itself comes after what was measured. The commands
   are those of a person in the flow, and name the change the page shows
   (added 2026-12-10, [ADR-0013](0013-task-flow.md), decision 15); where the
   id of the change cannot be told they name the commit. The commands are
   last, so that approving is not the first thing a reader can do.

3. **"What was not checked" holds only what the records say for certain.** A
   path that raises the risk changed and no test file changed with it; a
   criterion the agent's report leaves open; a sentence of the report that
   disagrees with the commit; a check the report calls passed and the kit has no
   result of; no report checked; no gate run; scenarios the project has and that
   were not run; changes not committed; an integration branch that has moved; no
   brief; a brief that cannot be read. It is a list of gaps, not a judgement,
   and it says "nothing was found" when there is none.

4. **The change, with the risky files first.** Files a risk rule names, highest
   risk first and opened; then files that a finding of a reviewer names, opened
   and marked with the finding (added 2026-12-09: a reader goes from a finding
   to its file, and the file said nothing of the finding); then code, tests,
   settings, docs. A finding shows its line only when the file has that line at
   the commit. Of a finding that names a file the commit does not change, or a
   path the commit has not, the page says so beside it; the page moves no file
   for it and guesses no other. A file is cut at 400 lines and a line at 300
   characters, and the cut says how to see the rest.

5. **One file, nothing loaded.** No script, no font, no picture, no link. Every
   text that came from an agent, a file or a commit is escaped. The headings are
   the kit's, in English or Traditional Chinese by the project's review
   language; what an agent wrote is shown as written.

6. **The answer of a report check is kept.** Beside the gate summaries of the
   commit, in the kit's own folder, outside the repository: the issues with
   their details and the report. The event keeps the verdict and the counts
   only, as before. Without it the page could not say which sentence disagrees.

7. **The page promises no merge the rule would refuse.** Added 2026-12-09.
   Where the rule asks for more than the reader's review brings, such as a
   review by an agent beside one by a person, the page says what a passing
   review by the reader would still leave owed: in what is asked, and above
   the commands. Before, it said that their review overrules a failed one and
   that `wt finish` then merges, which is so only where one review is enough.
   Where a review failed and the rule asks for an agent's, the page also says
   the two ways that end it: the change is changed, which is another commit
   with its reviews asked for anew; or the commit stays, a reviewer agent
   reviews it again, and the person's passing review comes after the last
   review that failed. Whenever an agent's review is owed, its command stands
   before the person's. Both are read from what the rule leaves owed, not from
   the level of risk: where the reader's review is enough, neither is shown.

## Consequences

- A reviewer starts from the gaps and the risky file. Whether that makes a
  review faster is not measured: it needs people reviewing with and without the
  page. The wait from "review asked" to "review recorded" is counted, with
  waiting and reading in one number.
- "No test file changed" is a coarse sign. A test file in the change does not
  mean the risky file is tested, and none does not mean it is not.
- The kit's folder now holds what an agent reported, next to reviewer verdicts
  and evidence, which it held already. Nothing of it is in an event.
- The page shows the commit as it is when the page is written. After a rebase
  the commit is another and the page of the old one is stale; the page says when
  the integration branch has moved.
- The sentences of the report check are English on a Chinese page.
- Nothing can be approved on the page. A person runs the command.
