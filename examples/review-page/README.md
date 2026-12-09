# The page a reviewer gets

When `asdk wt finish` stops because a person has to review a commit, it writes
one page for that commit and says where it is. `asdk review page --task <ID>`
writes it again.

A page has, from top to bottom: what is asked, why a person has to look, **what
was not checked**, what reviewer agents found and proved, the change with the
files a risk rule names first and the files a finding names next, what machines
checked, what the agent said, how
the task went, and the commands, last.

There are two pages here, each in English and in Traditional Chinese. The
project is fictional and the agents are scripts. Open a file in a browser; it
needs no network and loads nothing.

| Task | The moment | Pages |
| --- | --- | --- |
| DEMO-001 | Everything a machine can check has passed, and a review is still missing. Nothing was found unchecked; no reviewer agent has looked. | [English](DEMO-001.en.html), [Traditional Chinese](DEMO-001.zh-TW.html) |
| DEMO-002 | A change of high risk. The gate passed and a reviewer agent did not accept the commit. Four things were not checked, and one finding is proven. | [English](DEMO-002.en.html), [Traditional Chinese](DEMO-002.zh-TW.html) |

## DEMO-001: a review is missing

The task of `npm run demo`, at the moment its fourth scene asks for the review.
The agent's report agrees with the commit, the scenarios ran, and the page has
little to say besides the change itself.

## DEMO-002: a reviewer did not accept the change

An agent adds a call that deletes every done item, in two files and with no
test. Its report names one of the two files and calls a check passed that was
never run. The tests of the project pass. The change has a defect they do not
see: after clearing, the next item that is added takes the id of an item that
is still there and replaces it.

The task was declared low risk. One of the two files is the store of the
items, which a rule of the project makes high risk, so the policy asks for a
review by an agent and one by a person. The page says what that means for the
reader: a passing review by them overrules the failed review, and the merge
then still needs a review by an agent.

That rule is not in [`examples/demo-api`](../demo-api/). The example adds it
to its own copy of the project before the task starts, because the task of
`npm run demo` changes the store too.

What is a script, and what is not:

| Scripted | Done by the kit, as on a real task |
| --- | --- |
| the risk rule for the store, the brief, the agent's commit and its report | the gate on the commit, and the risk raised by the path |
| the reviewer's verdict: [written by hand](../../tools/lib/example-reviewer.mjs), not by a model, and the page says so in the reviewer's summary | the check of the report against the commit; the run of the reviewer's test on the commit, which fails, so the finding counts as proven; the refusal to merge; the page |

So the page shows what a reviewer's finding looks like to a person. It does not
show that a model finds this defect: for what reviewer agents found in
arranged cases and in an experiment, see [docs/findings.md](../../docs/findings.md).

The file with the defect, `src/todos.mjs`, is first on the page and open,
because the rule names it. Both files carry the mark of the finding that names
them, and the proven finding says its line. A file that a finding names and no
rule names would come after the files of the rules, open as well.

## Where they come from

Written by `node tools/make-review-example.mjs`. Tests hold each file against
the page a fresh run makes, the hashes and times of the run aside
([ADR-0012](../../docs/adr/0012-review-page.md)).
