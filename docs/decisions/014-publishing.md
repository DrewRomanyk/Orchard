# 014 · From accepted to the project's branch

Accepted by the project lead on 2026-12-23, and built. Drew's word on [two questions](#questions-for-drew) is open. Orchard has opened pull requests in its own repository since #259, and they were merged.

## Decision

**Publishing is a tap of the owner, one for each pull request.** Accepting never does it, and there is no standing permission. No worker, no Lead and no kind of artifact has a word for it.

**A project first gets a place:** GitHub, `owner/name`, branch. From then on Orchard also reads that branch, and nothing else changes.

**The tap shows all that leaves this computer:** the repository, the branch, the base, title, text, the commit with its author, and the changed files. If anything but title and text changed since, it is refused. A newer commit on the base branch alone does not refuse it. The page also says, where it applies:

- "Everybody can read this," for a public repository.
- "Sending may start programs on GitHub with the secrets of this repository, before anybody merges." It names changed files below `.github/workflows`.
- Which checks failed or were missing at Accept, and which files can be run from now on.
- Which files do not fit together with the newest base branch. That is a remark and refuses nothing. It is git's own answer without the project's attributes, so it can name a conflict that the project would not have, and miss one that it would. If git cannot tell in five seconds, the page says that nobody knows.

**One commit, with the files that were accepted.** Its parent is the commit that the task started from, and author and committer are the one that the owner's git says. **No text of an agent goes into it that the owner did not see in a field of their own.** GitHub does not read a commit as Markdown: `Fixes #12` closes the issue, and `[skip ci]` turns the project's checks off. The agent's saves stay in Orchard.

**Title and text are the owner's.** A title with words that close an issue, call people, name an author or skip checks is refused, and the page names the word. The text starts with the outcome, the summary, its gaps, the phases left out, the checks as they stood and which agents did it. GitHub can copy it into the commit of a squash, so Orchard breaks such words apart in what it proposes, and says so.

**Orchard sends it with the owner's own `gh`,** from its own copy, so no hook of the project runs, and keeps no token. If `gh`, the sign-in, the right to push or the place is missing, the page says which one.

**Merging stays on GitHub.** Once a minute and before a start, Orchard fetches the place's base branch into its own copy and asks about its open pull requests by their numbers. If it cannot read, it goes by the last state, tries less often, and says so in one quiet line. It never touches the owner's folder.

| How it was merged | What proves it |
|---|---|
| With a merge commit | The base branch contains the commit that was sent |
| Squash or rebase | GitHub says that this pull request was merged at exactly the commit that was sent, and as which commit. The base branch contains that one. |
| Somebody added commits first, then squash | Nothing. The owner says it. |

**The next task starts from the merged state.** Of the two base branches, in the owner's folder and at the place, a start takes the one that contains the other. If neither does, it is refused and names both.

**Why never on top of the base branch of now.** The accepted files are a whole state of the project, without what others merged since. On the newest base, the commit would take all of that out again.

## Nothing twice

The tap is written down before anything is sent, with everything that goes into the commit, so a second try makes the same commit with the same ID. A new branch is pushed only if none of this name exists.

- **A lost answer is looked up, never repeated.** If the branch is at our commit, it goes on. If nobody can tell whether the pull request was opened, a look that finds nothing proves nothing for ten minutes.
- **After a stop in between** the page shows how far it came. "Finish" does the rest, with the same refusals as the first tap. "Leave it" changes nothing at GitHub.
- **A branch or pull request of somebody else is never touched.** Orchard says what is there and offers another name. The same goes for a copy of the repository with the same branch.
- **A later result** goes on top of the commit that was sent, never as a forced push, and needs its own tap. If the pull request is merged or closed by then, there is a new one that names the old one. A task has only one open.
- **If somebody took a part of a merged one back since,** Orchard refuses and names the files. Otherwise only what came later would arrive, and the task would count as merged.
- **If more people can read the repository than at the tap,** "Finish" is refused.
- Orchard removes nothing at GitHub.

**Limits that stay:**

- GitHub opens a pull request for a branch and not for a commit, so somebody can still change the branch within that second. Orchard then reads what it opened, and says if the owner should close it.
- If others changed the same lines since, or renamed a file, git cannot tell whether a part was taken back.
- Somebody can open a closed pull request again in the moment before Orchard opens the next one.

The cases are in [a journey](../../journeys/build-on-others.rs), the [runner's tests](../../crates/runner/tests/git.rs) and beside the code. They run against a folder and a stand-in for `gh`, so no test reaches GitHub. Recognizing a squash or a rebase was tried only against the stand-in.

## The newest base branch comes into open work

Accepted by the project lead on 2026-12-24, as [issue 252](https://github.com/DrewRomanyk/Orchard/issues/252). A worker has a copy without any remote, so it cannot fetch what others merged since.

**The owner chooses it with Continue, off at first. It never happens by itself.** Orchard merges the last save and the newest base branch in its own copy, without any program of the project. That merge commit is the first save of the next worker. The page says before the tap what would come in and which files do not fit. From then on the work counts as begun at the newer commit, and earlier saves keep their own start.

- **Conflicts are the worker's to solve.** A text gets both sides between marks. The brief names each file. A result with such marks in it is refused.
- **Work of this task that was taken out of the base branch** goes out of the open work too, and git calls that no conflict. So the page and the brief name the files.
- **If the base branch was rewritten** and lacks the commit where the work began, it is refused. What others did would count as this task's work.
- **After it, another one waits** until a worker handed in a result, because it would hide what the first one left to solve.
- **Only the phase where the work begins can get it.** Later phases build on its accepted result, and a reviewer cannot solve a conflict. [Issue 100](https://github.com/DrewRomanyk/Orchard/issues/100) has what stays open.

## A part of Orchard, or a kind of artifact?

**A part of Orchard, behind a border of four calls:** look at the place, send the commit, open the pull request, say how it stands. A [kind](018-artifacts.md) acts on something that is there already and gets no code. Publishing sends the accepted commit out of Orchard's own copy, and only then there is a pull request to follow. Another place for work is later a second one behind the same border. GitHub Enterprise already works, because `gh` knows its host.

**A case that has to fail.** The owner's own `next` has three commits that they never pushed, and the task started from them. Orchard refuses: "Your next has 3 commits that are not on GitHub. They would be sent too. Push them first."

## Left out

Drafts, reviewers and labels. Several pull requests for one task, and stacks. Forks. Moving the owner's own branches. Signed commits: if a repository demands them, GitHub refuses the merge.

What happens at the pull request afterwards, such as checks, comments and the merge, belongs to [its kind](../../kinds/pull-request/kind.json).

## Questions for Drew

1. **One commit, or all saves of the agent?** Pick: one. Against it: the ID on GitHub is not the one that was accepted. Orchard keeps both, and the page shows them together.
2. **Whose name is on the commit?** Pick: the owner's, as in their other commits, with the agent named in the text. The address is then visible to whoever can read the repository, so the tap shows it.
