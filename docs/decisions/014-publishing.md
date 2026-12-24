# 014 · From accepted to the project's branch

Accepted by the project lead on 2026-12-23. Drew's word on [two questions](#questions-for-drew) is open, and until then the picks there count. Nothing of it is built. It answers the largest gap that the first task of Orchard on itself showed: after Accept, everything is by hand.

## What is missing today

1. Accept adds a branch to the owner's folder. Sending it, writing the pull request and merging are by hand.
2. **Orchard would not notice the merge.** It reads the base branch in the owner's folder. A merge on GitHub is not there until the owner pulls, so whatever waits for it waits on, and the next task starts from old code.
3. A squash makes another commit. Git then cannot prove the merge, and the owner has to say it.

## Decision

**Publishing is a tap of the owner, one for each pull request.** Accepting never does it, and there is no standing permission. No worker, Lead or connector has a word for it, and the table `grants`, which is for workers, is not used.

**A project first gets a place.** In its settings the owner chooses where its work goes: GitHub, `owner/name`, branch. Orchard suggests what the base branch follows in the owner's folder. From then on Orchard also reads that branch, and nothing else changes.

**The tap shows all that leaves this computer:** the repository, the branch, the base, title, text, the commit with its author, and the changed files. If the repository is public, it says: "Everybody can read this." It also says so if checks failed or were missing at Accept. If anything but title and text changed since, the tap is refused and the page shows the new state.

**One commit, with the files that were accepted.** Its message is the title and the text. Its parent is the commit that the task started from, and its author is who the owner's git says. The agent's saves stay in Orchard. "Implemented the Needs you empty-state rule in … Next: attach evidence" is a note to the next worker and no history. The files are the same to the byte, so the checks still speak for them.

**Title and text are the owner's.** The title starts as the task's title. The text starts with the result's summary, its gaps, the checks as they stood and which agent did it. What an agent wrote can call people with `@` or close an issue with `Closes #5`. That works in the title, in the text and in the message of a commit, so Orchard puts those in backticks at first, in the title too: a Lead may have written it. The owner may take them out.

**Orchard sends it, with the owner's own `gh`.** It pushes from its own copy, so no hook of the project runs. `gh` gives git the sign-in for that one call, and Orchard keeps no token. It uses `gh api`, with the text on standard input. If `gh`, the sign-in, the right to push or the place is missing, the page says which one, and shows the branch to copy as today.

**Merging stays on GitHub.** Once a minute and before a start, Orchard fetches the place's base branch into its own copy, and asks GitHub about each open pull request of its own. It never touches the owner's folder.

**Reading is as careful as sending.** The fetch gets the sign-in from `gh` for that one call, never asks for anything, runs no hook and ends after a time limit. It brings the base branch and nothing else. If it fails, Orchard goes by the last state that it read. It tries less and less often, at most once in ten minutes, and right before a start. The settings and the place beside Start say in one quiet line since when and why. That is no news and no notice, however long it lasts.

| How it was merged | What proves it |
|---|---|
| With a merge commit | The base branch contains the commit that was sent |
| Squash or rebase | GitHub says that this pull request was merged at exactly the commit that was sent, and as which commit. The base branch contains that one. |
| Somebody added commits first, then squash | Nothing. The owner says it, as today. |

The repository stays the only source. GitHub only says which commit to look for.

**The next task starts from the merged state, without anybody's hands.** Of the two base branches, in the owner's folder and at the place, a start takes the one that contains the other. If neither does, it is refused and names both. If the place does not answer, it takes the last known one and says how old it is. A step that waits for a merge goes on waiting then.

## Nothing twice

The tap is written down before anything is sent, with the time that goes into the commit. So a second try makes the same commit, with the same ID.

| What happens | What Orchard does |
|---|---|
| The same tap again, or from a second page | Shows the first one |
| The answer to the push is lost | Looks at the branch. If it is at our commit, it goes on. |
| The answer about the pull request is lost | Looks for one from this branch. GitHub allows only one open for the same two branches. |
| Orchard is stopped in between | Looks, and shows how far it came. The rest needs a tap: "Finish". |
| A branch of this name has something else | Changes nothing there, and offers another name |
| A later result of the same task | The next commit on top of the one that was sent, never a forced push. It needs its own tap. |

Tried with two repositories in a folder: the same push twice says "up to date", and a push over somebody else's commit is refused.

## A part of Orchard, or a connector?

**A part of Orchard, behind a small inner border.** [Connectors](010-private-extensions.md) do not run yet. They need the sandbox, the tunnel and the consent first, and by design they only read, besides `set_exposure`. Publishing would be the riskiest action to begin with.

The border has four calls: look at the place, send the commit, open the pull request, say how it stands. What is stored names a kind of place and not `gh`. Orchard makes the commit, the text and the tap for every place. So another place for work is later either a second kind here, or one more listed action of a connector with the same record. GitHub Enterprise already works, because `gh` knows its host.

## The smallest contract

What the page reads (`GET …/results/{id}/publication`), and what the tap sends back unchanged except for title and text:

```json
{
  "place": { "kind": "github", "host": "github.com", "repository": "tide/timer", "public": false },
  "base": { "branch": "next", "commit": "9a2f4cf…" },
  "branch": "orchard/t2-say-what-a-new-visitor-should-do-first",
  "parent": "ecb0ac5…",
  "files": "e9081f2…",
  "author": "Kim <kim@example.com>",
  "title": "Say what a new visitor should do first",
  "text": "…"
}
```

Then a state: `sending`, `half` (with what is there and what is missing), `open`, `merged` or `closed`, with number and address, and when it was last read.

**An example.** The result `e9081f2` is accepted. The owner taps "Open a pull request…", shortens the text and taps "Send to tide/timer". The pull request is there with one commit. They merge it on GitHub. A minute later the task says "Merged", and a task that waited for it can start from code that has it. Nobody opened a terminal.

**A case that has to fail.** The owner's own `next` has three commits that they never pushed, and the task started from them. The pull request would send these along. So Orchard compares the parent with the place's base branch and refuses: "Your next has 3 commits that are not on GitHub. They would be sent too. Push them first."

## Left out

Merging and auto-merge. Drafts, reviewers and labels. Comments and check results from GitHub (that is the connector for reading). Several pull requests for one task, and stacks. Forks. Resolving conflicts: GitHub shows them. Moving the owner's own branches. A pull request for a task with an open phase. Signed commits: if a repository demands them, GitHub refuses the merge.

## Steps

Each is one small or medium pull request.

1. A project's place, reading its base branch, and starting from the newer one. **This alone helps at once,** also for merges that somebody made by hand.
2. What would be sent, only to read, with every refusal.
3. The tap: record, commit, push, pull request, and going on after a stop. Tested against a folder as the place and a stand-in for `gh`, so no test reaches GitHub.
4. The page.
5. Merges by squash, and the state of the pull request.

## Questions for Drew

1. **One commit, or all saves of the agent?** Pick: one. Against it: the ID on GitHub is not the one that was accepted. Orchard keeps both, and the page shows them together.
2. **Whose name is on the commit?** Pick: the owner's, as in their other commits, with the agent named in the text. The address is then visible to whoever can read the repository, so the tap shows it.
