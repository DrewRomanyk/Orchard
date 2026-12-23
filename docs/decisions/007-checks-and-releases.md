# 007 · Checks without GitHub, and what may be released

Accepted by Drew on 2026-12-22: no CI on GitHub, checks run with the agents, one runner looks after `main`, and a release is not simply the newest `main`. The details below are the Lead's proposal. Nothing is built, see [issue 27](https://github.com/DrewRomanyk/Orchard/issues/27).

## Why

Checking every merge in full makes everybody wait for the slowest check. Checking nothing lets a broken `main` go unnoticed. So a change is checked quickly before it is merged, and `main` is checked fully right after, as fast as one runner manages.

## How

| When | Who | What |
|---|---|---|
| Before merging | The agent that made the change | The checks that fit it. Their result, for that exact commit, goes on the pull request. |
| After merging | One runner, one run at a time | Takes the newest `main`, skips what is in between and runs everything, in a Linux container and on a Mac |
| All passed | The runner | Moves the branch `green` to that commit |
| Something failed | The runner | Runs the failed check again. If it fails twice, it looks for the first bad commit since `green` and hands Orchard one item with the check, the commits and the log. |
| Fixing | The Lead | Starts a fix or suggests taking the change back. The next passing run closes the item. |

- **One item per failure.** While `main` is broken, further runs add to that item.
- **A check that fails and then passes** is noted as unreliable. It does not stop `green`, and the list is worth a task now and then.
- **Only the runner moves `green`,** and only forward.

## Releases

A release is a version tag such as `v0.3.0` on a commit that `green` has reached. Only the owner sets it. So there are three steps to choose from: `main` is the newest, `green` passed everything, and a tag was released. An installed Orchard follows tags, or `green` for those who want each new thing early.

## What this costs

- `main` can be broken for a while. Whoever needs a sound start takes `green`.
- If the runner's machine is off, `green` stands still. The page has to say since when.
- Two changes that are fine alone can break together. That shows only after merging.

Look at this again when people outside the project send changes. Their code must never run on the owner's machine without a container and a tap.
