# 007 · Checks without GitHub, and what may be released

Accepted by Drew on 2026-12-22: no CI on GitHub, checks run with the agents, one runner looks after `main`, and a release is not simply the newest `main`. The details are the Lead's proposal. Nothing is built, see [issue 27](https://github.com/DrewRomanyk/Orchard/issues/27).

**Why.** Checking every merge in full makes everybody wait for the slowest check. Checking nothing lets a broken `main` go unnoticed.

| When | Who | What |
|---|---|---|
| Before merging | The agent that made the change | The checks that fit it. Their result, for that exact commit, goes on the pull request. |
| After merging | One runner, one run at a time | Takes the newest `main`, skips what is in between and runs everything, in a Linux container and on a Mac |
| All passed | The runner | Moves the branch `green` to that commit, only forward. Nobody else moves it. |
| Something failed twice | The runner | Looks for the first bad commit since `green` and hands Orchard one item, however many runs fail after it |
| Fixing | The Lead | Starts a fix or suggests taking the change back |

A release is a version tag on a commit that `green` has reached, and only the owner sets it. An installed Orchard follows tags, or `green` for those who want each new thing early.

**What this costs.** `main` can be broken for a while, and two changes that are fine alone can break together. If the runner's machine is off, `green` stands still, and the page has to say since when.

**Changed since.** GitHub starts the checks since December 27, 2026, on computers of the owner ([005](005-join.md#github-starts-the-checks)). The branch `green` and releases are still not built.

Look at this again when people outside the project send changes. Their code must never run on the owner's machine without a container and a tap.
