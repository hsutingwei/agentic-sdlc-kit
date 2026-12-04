# The page a reviewer gets

When `asdk wt finish` stops because a person has to review a commit, it writes
one page for that commit and says where it is. `asdk review page --task <ID>`
writes it again.

The two files here are that page for the task of `npm run demo`, at the moment
its fourth scene asks for the review: [in English](DEMO-001.en.html) and
[in Traditional Chinese](DEMO-001.zh-TW.html). The project is fictional and the
agent is a script. Open a file in a browser; it needs no network and loads
nothing.

A page has, from top to bottom: what is asked, why a person has to look, **what
was not checked**, what reviewer agents found and proved, the change with the
files a risk rule names first, what machines checked, what the agent said, how
the task went, and the commands, last.

Written by `node tools/make-review-example.mjs`; a test holds the files against
the page the demo makes, the hashes and times of the run aside
([ADR-0012](../../docs/adr/0012-review-page.md)).
