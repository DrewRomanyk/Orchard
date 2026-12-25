# 014 · From accepted to the project's branch

Accepted by the project lead on 2026-12-23. Drew's word on [two questions](#questions-for-drew) is open, and until then the picks there count. Built are the first two of [the steps](#steps). It answers the largest gap that the first task of Orchard on itself showed: after Accept, everything is by hand.

## What is missing today

1. Accept adds a branch to the owner's folder. Sending it, writing the pull request and merging are by hand.
2. **Orchard would not notice the merge.** It reads the base branch in the owner's folder. A merge on GitHub is not there until the owner pulls, so whatever waits for it waits on, and the next task starts from old code.
3. A squash makes another commit. Git then cannot prove the merge, and the owner has to say it.

## Decision

**Publishing is a tap of the owner, one for each pull request.** Accepting never does it, and there is no standing permission. No worker, Lead or connector has a word for it, and the table `grants`, which is for workers, is not used.

**A project first gets a place.** In its settings the owner chooses where its work goes: GitHub, `owner/name`, branch. Orchard suggests what the base branch follows in the owner's folder. From then on Orchard also reads that branch, and nothing else changes.

**The tap shows all that leaves this computer:** the repository, the branch, the base, title, text, the commit with its author, and the changed files. If anything of this but title and text changed since, the tap is refused and the page shows the new state. A newer commit on the base branch alone does not refuse it. The page shows that commit, but the same things are sent, because GitHub compares with the commit that ours starts from. Where it applies, it also says:

- "Everybody can read this," for a public repository.
- "Sending may start programs on GitHub with the secrets of this repository, before anybody merges." It names changed files below `.github/workflows`. It always says "may", because GitHub can also take a program from another branch, and other services listen too.
- Which checks failed or were missing at Accept.
- Which files do not fit together with the newest commit of the base branch, when Orchard read that, and what happens then: GitHub opens the pull request, and somebody has to solve the conflict before a merge. This is a remark and refuses nothing. Git gets five seconds for it. If it cannot tell by then, the page says that nobody knows, and never that all is well. The answer is git's own: settings of the owner and attributes in the project, which could name a program for merging, do not count. So it can differ both ways. With `union` in `.gitattributes` Orchard can name a conflict that the project would not have. With `*.lock -merge` the project asks for a conflict that Orchard does not see, and the page names none.
- "Orchard could not check whether your sign-in may send workflow files," if some changed and GitHub does not say it. GitHub takes them only from a sign-in with the scope `workflow`. If it says that the scope is missing, that is a refusal, with the command that adds it. Orchard never runs that command.
- Which files can be run from now on, or not any more. Of a file that is not text, nothing else would show it.

**One commit, with the files that were accepted.** Its message is the title, and at most one line that Orchard writes itself, such as "Made with Orchard by Antigravity". **No text of an agent goes into it that the owner did not see in a field of their own.** GitHub does not read a commit as Markdown, so nothing there can be made harmless with backticks: `Fixes #12` closes the issue, and `[skip ci]` or `skip-checks: true` turns the project's checks off. Its parent is the commit that the task started from. Author and committer are both the author that the owner's git says, so `Orchard <orchard@localhost>` is never sent. The agent's saves stay in Orchard. "Implemented the Needs you empty-state rule in … Next: attach evidence" is a note to the next worker and no history. The files are the same to the byte, so the checks still speak for them.

**Title and text are the owner's.** The title starts as the task's title. A title with words that close an issue, call people, name an author or skip checks is refused, and the page names the word. The text is only in the pull request. It starts with the task's outcome, the summary of the result and of those before it that its work builds on, its gaps, the phases that [the owner went on without](012-who-decides.md#going-on-without-a-phase), the checks as they stood and which agents did it. Everybody counts whose saved work is in the accepted commit, not only who worked last. GitHub can copy that text into the commit of a squash. So in the text that it proposes, Orchard takes out signs that nobody can see, because a word can hide behind one, and breaks these words apart, for example "Fixes" and "#12" with a word in between, and does not rely on backticks. Only a name in backticks stays, such as `@scope/package`, because a commit calls nobody. The page says that Orchard changed the text. The owner may write there what they want. What the owner wrote about their own tests when they accepted a result stands in the text too, below what the worker names as missing.

**Orchard sends it, with the owner's own `gh`.** It pushes from its own copy, so no hook of the project runs. `gh` gives git the sign-in for that one call, and Orchard keeps no token. It uses `gh api`, with the text on standard input. If `gh`, the sign-in, the right to push or the place is missing, the page says which one, and shows the branch to copy as today.

**Merging stays on GitHub.** Once a minute and before a start, Orchard fetches the place's base branch into its own copy. It also asks GitHub about each open pull request of its own: once a minute about all of a project, and before a start that the owner taps about those that the task waits for. It does not ask about a dropped task or about one that counts as merged already. It asks by the number, so it does not matter what GitHub still lists after a merge. A closed one can be opened again and merged, so Orchard goes on asking about it, but only every ten minutes and before such a start. An answer that names another number or another repository is none, so after a rename Orchard says that it cannot ask how the pull request stands. A merge commit is seen all the same, once the project's settings have the new name. It never touches the owner's folder.

**Reading is as careful as sending.** The fetch gets the sign-in from `gh` for that one call, never asks for anything, runs no hook and ends after a time limit. It brings the base branch and nothing else, also no tags. If it fails, Orchard goes by the last state that it read. It tries less and less often, at most once in ten minutes, and right before a start. The settings and the place beside Start say in one quiet line since when and why. That is no news and no notice, however long it lasts.

| How it was merged | What proves it |
|---|---|
| With a merge commit | The base branch contains the commit that was sent |
| Squash or rebase | GitHub says that this pull request was merged at exactly the commit that was sent, and as which commit. The base branch contains that one. |
| Somebody added commits first, then squash | Nothing. The owner says it, as today. |

The repository stays the only source. GitHub only says which commit to look for. **So Orchard looks for the commit that was sent and for the one that GitHub names, besides the accepted one.** Any of them is enough. Before a merge GitHub names a trial of its own there, and that counts for nothing. The task keeps the proof, with the number of the pull request.

**The next task starts from the merged state, without anybody's hands.** Of the two base branches, in the owner's folder and at the place, a start takes the one that contains the other. If neither does, it is refused and names both. If the place does not answer, it takes the last known one and says how old it is. A merge that Orchard saw there before goes on counting then, because only a rewritten branch could undo it, and the next good read notices that. A step whose merge it has not seen yet goes on waiting. Whether something is merged is asked of each of the two branches by itself, so also when each has commits of its own, what one of them has counts.

## Nothing twice

The tap is written down before anything is sent, with everything that goes into the commit: author, committer and one time for both, the time of the tap. So a second try makes the same commit, with the same ID. A new branch is pushed only if none of this name exists (`--force-with-lease=<branch>:` with nothing after the colon).

| What happens | What Orchard does |
|---|---|
| The same tap again, or from a second page | Shows the first one |
| The answer to the push is lost, or it runs out of time | Looks at the branch. If it is at our commit, it goes on with the same tap, because nothing is unknown any more. Otherwise the rest needs a tap. |
| The answer about the pull request is lost | Looks for one from this branch, also among closed and merged ones. Otherwise a branch that was deleted after its merge would be made again. GitHub allows only one open for the same two branches. If it finds none, nobody knows yet: GitHub can still be at it. |
| Orchard is stopped in between, or a step takes longer than its time limit | Looks, and shows how far it came. The rest needs a tap, "Finish", which is refused for the same reasons as the first one. Orchard writes down that the branch arrived before it asks for the pull request. |
| It did not get to the end | It stands under "Needs you", with what happened. An answer that was lost gets ten minutes first, because Orchard looks for it by itself. It measures them while it runs, because the time of day can jump, and begins them anew after a restart. If GitHub still cannot be asked then, it stands there too, with the reason. A finished task that nobody sent asks for nothing. |
| The owner wants to leave it at that | "Leave it" takes it off "Needs you" and changes nothing at GitHub. The card goes on saying what is there or may be there, and still offers "Finish" and a new one. Another try that fails is news again. |
| The owner reopens a phase after sending | Changes nothing there. Before the tap the page says what stays: one that is on its way still arrives, an open one can still be merged, and what is accepted next goes onto it or into another one. |
| A branch of this name has something else, also if somebody made it a moment before the push | Changes nothing there, and offers another name |
| Somebody changes the branch between the push and the opening | Orchard looks at the branch right before it opens, and opens nothing if that is not our commit any more. **A limit stays:** GitHub opens a pull request for a branch and not for a commit, so somebody can still change it within that second. Then Orchard reads what the opened one has. With our commit in it, it is ours and the task says that it has more. Without it, the task says that this pull request was opened as the owner, without their work, and that they should close it there. |
| A pull request from our branch, but of another commit | Before our branch arrived there, it is an older one and does not count. Afterwards Orchard reads the list of its commits. If ours is one of them, it is ours, also if it was merged as a squash and its branch is gone. If not, Orchard names it and opens nothing. |
| The same owner has a copy of the repository, with the same branch | A pull request from there is not ours, also with the same commit. |
| GitHub's list of pull requests or of commits is full, at 100 | What is not in it can be behind it. So nobody knows, and Orchard opens nothing. |
| Our branch arrived, and is gone now | It is never sent a second time. Orchard says it, and a new tap can send it anew. |
| More people can read the repository than at the tap, because it became public or internal | "Finish" is refused. The owner looks again and sends it anew. |
| A later result, and the pull request is open | The next commit on top of the one that was sent, never a forced push. It needs its own tap. The push says which commit it expects there, so it changes nothing if somebody was faster. The title and text of the pull request stay as they are at GitHub, and the page shows them as they are there now, with the request to look if they still fit. Only the commit gets a line of its own. Orchard proposes the first sentence of what the first worker since then wrote, because "later changes" says nothing and the last one often tells only of a repair. If a word in it would do something on GitHub, it proposes "later changes" after all. Orchard knows this pull request by its number, so it searches for none and adds no branch. |
| The later commit was pushed, or perhaps, and the pull request does not show it | Nobody knows yet, also after a stop or an error, and also if GitHub shows an older commit or says that it is closed. The answer can be an old one. Orchard asks by the number until it is there, or until the ten minutes are over. |
| A later result, and the pull request is merged or closed | A new branch and a new pull request, whose text names the old one. Its commit goes on top of the newest one that was sent and that the base branch has, and otherwise on the commit that the task started from. After a squash the base branch has none of them, so there it can conflict. It never goes on top of something older than that start. The branch gets a name that no pull request of this task had. |
| One of its pull requests was merged, and somebody took a part of that back since | Orchard refuses, also while a later one is open on top of it, and also at "Finish". Otherwise only what came later would arrive, and the task would count as merged. It looks at every commit that was sent and merged, file by file, and names the files. Two things do not count: what the task took out itself since, and a file that already looked like that where the work begins now. **A limit stays:** if others changed the same lines since, git cannot tell whether a part was taken back. The page says that before the tap, and refuses nothing. Nobody follows new names: if the base branch renamed a file of this task, and that came into the work, and somebody removes the file there later, Orchard does not notice. |
| One that was closed is open again, and it is not the last one | Orchard asks about each of them that is at the same place, before the tap, at "Finish" and after the push. It opens no second one, and the owner closes the older one first. |
| The one before was closed, and is open again when Orchard finishes the next one | Orchard asks about it at "Finish" and once more after the push, and opens no second one. "Send it anew" goes onto the one that is open. **A limit stays:** somebody can still open it again in the moment between that question and the opening. |
| A later result, and the newest base branch came into the work since | The same, and the commit names that one as its second parent. So GitHub does not count what others did there as part of this task. The files that the page shows are all that the task changes on top of it. If one of its pull requests is merged there and the newer base does not have that yet, the commit goes on top of what was sent and names the newer base as the second parent too. That commit can have the same files as the one before, if the worker solved a conflict by keeping the task's side. GitHub shows the conflict until it has the second parent, so only then such a commit is sent. If both fit together and give the same files, there is nothing to send. |
| Its pull request is merged or closed right before the later commit arrives | The commit is on the branch, and in no pull request. Orchard says so after the ten minutes, and "Send it anew" makes another one. |
| Somebody moved the branch on GitHub, such as with "Update branch" | Says so, sends nothing there, and offers a new pull request that names the old one. The old one has to be closed first, because a task has only one open. |

**Why never on top of the base branch of now.** The accepted files are a whole state of the project, and they do not have what others merged since. On top of the newest base, the commit would take all of that out again. From the older commit, GitHub brings both together, and shows a conflict if there is one.

Tried with two repositories in a folder: the same push twice says "up to date", and a push over somebody else's commit is refused.

## The newest base branch comes into open work

Accepted by the project lead on 2026-12-24, as [issue 252](https://github.com/DrewRomanyk/Orchard/issues/252). A worker has a copy without any remote, so it cannot fetch what others merged since. Orchard could only say that files conflict.

**The owner chooses it with Continue, also after a reopen. It never happens by itself.** Orchard merges the last save and the newest base branch in its own copy, as it does to look for conflicts: no program of the project runs. The merge commit is the first save of the next worker, with both as its parents.

**The page says before the tap what would come in:** how many commits, which files do not fit, and where somebody took work of this task out there again. It is a choice beside Continue, off until the owner takes it. If git cannot tell in time, the page says that and the owner can still choose it. If it cannot come in at all, the page says why, without the choice.

**From that save on, the work counts as begun at the newer commit.** "What this task changed" is then everything on top of what others did. One place answers it for the page, the brief, the reviewers, the conflict check and the parent of a pull request. An earlier save keeps the start that it had, so what was accepted before looks the same afterwards.

| Case | What happens |
|---|---|
| Lines of a text do not fit | The file gets both sides between marks that name the two commits. The brief names the files and the task to solve them. |
| One side removed a file, or it is no text | The save has one side. The brief names the file. After two different new names, both files are there. |
| One side has a file where the other one has a folder or a link | Git adds `~` and a commit to the name of the file. The brief gives the real name and says that no such name may stay. |
| The worker hands in a result with such marks in it | It is refused, and the run goes on. Only marks and names with these two commits count, so a file that shows such lines for another reason holds nothing back. The line `=======` names no commit. It counts until a result was handed in, in the files that conflicted, and only if neither side had such a line. |
| Work of this task was merged and taken out of the base branch again | Then it goes out of the open work too, and git calls that no conflict. The owner may want it, so it is not refused. The save's note and the brief name the files, and the worker brings back what the task still needs. |
| The base branch came in, and no worker handed in a result since | Another one is refused, because it would hide what the first one left to solve. The owner continues without it first. |
| The base branch does not have the commit where the work began, because somebody rewrote or rewound it, or the project has another one now | It is refused. What others did would count as this task's work. |
| Nothing conflicts | The brief still asks to check that everything builds and works, because that can break too. The project's checks run on the merge as on every save. |
| The base branch got another commit since the page was loaded | The tap is refused, as for Start. Orchard asks for the newest commit at the tap. |
| Nothing was saved yet | The next worker starts at the newer commit |
| The work was merged and goes on | What was sent is a commit of its own, and the saves do not have it. So git can name conflicts between the two copies of the same change, after a squash and after a plain merge. The worker solves them. |

**Only the phase where the work begins can get it, and only if it may change files.** Later phases build on its accepted result, and a reviewer cannot solve a conflict. For them the owner reopens the first one. What this means for [a merge that a later phase waited for](009-waiting.md#what-this-costs) stays open in [issue 100](https://github.com/DrewRomanyk/Orchard/issues/100).

## A part of Orchard, or a connector?

**A part of Orchard, behind a small inner border.** [Connectors](010-private-extensions.md) do not run yet. They need the sandbox, the tunnel and the consent first, and by design they only read, besides `set_exposure`. Publishing would be the riskiest action to begin with.

The border has four calls: look at the place, send the commit, open the pull request, say how it stands. What is stored names a kind of place and not `gh`. Orchard makes the commit, the text and the tap for every place. So another place for work is later either a second kind here, or one more listed action of a connector with the same record. GitHub Enterprise already works, because `gh` knows its host.

## The smallest contract

The page reads all that would be sent at `GET /api/tasks/{id}/pull-request`, as [`PullRequest`](../../crates/host/src/types.rs) and [an example of it](../../web/src/api/fixtures/host/PullRequest.json). The tap (`POST` to the same address) sends its `sends` back unchanged, with title and text beside it. The answer comes before anything has left, and Orchard sends right after it. If something speaks against sending, the answer is a refusal that says what. A title that cannot be sent is no refusal, because the owner can change it right there.

Then the task has a `pullRequest` with a state: `sending`, `half` (with what is there, what is missing and what nobody knows) or `opened`, with number and address, and the commit that was sent with its time. Of one that was opened it says whether it was open, closed or merged when Orchard asked last, and why, if Orchard cannot ask now. Whether the work is in the base branch is another sentence. `POST …/pull-request/finish` goes on with one that is `half`, and only if the project's work still goes to the same place. A new tap can replace it instead, once it is certain that no pull request was opened. After a lost answer, or if Orchard was stopped, one can still arrive. So for ten minutes a look that finds nothing proves nothing, and a new tap is refused and says how long. The new one starts with the title and text that the owner sent before, if it is about the same result. GitHub ends its own work on a question after ten seconds, but a `gh` or a push that a stopped Orchard left behind can wait for a network much longer. Orchard removes nothing at GitHub, so the page names the branch that the replaced one leaves there, before the tap and after it.

**An example.** The result `e9081f2` is accepted. The owner taps "Open a pull request…", shortens the text and taps "Send to tide/timer". The pull request is there with one commit. They merge it on GitHub. A minute later the task says "Merged", and a task that waited for it can start from code that has it. Nobody opened a terminal.

**A case that has to fail.** The owner's own `next` has three commits that they never pushed, and the task started from them. The pull request would send these along. So Orchard compares the parent with the place's base branch and refuses: "Your next has 3 commits that are not on GitHub. They would be sent too. Push them first."

## Left out

Merging and auto-merge. Drafts, reviewers and labels. Comments and check results from GitHub (that is the connector for reading). Several pull requests for one task, and stacks. Forks. Resolving conflicts on GitHub. Moving the owner's own branches. A pull request for a task with an open phase that the owner did not leave out. Signed commits: if a repository demands them, GitHub refuses the merge.

## Steps

Each is one small or medium pull request.

1. A project's place, reading its base branch, and starting from the newer one. **This alone helps at once,** also for merges that somebody made by hand. Built, without two things: the owner types the repository, because Orchard does not read the settings of their folder yet, and only the project's settings say that GitHub cannot be read, not the place beside Start.
2. What would be sent, only to read, with every refusal. Built, except for the refusals about an earlier pull request of the same task, which need the record of step 3.
3. The tap: record, commit, push, pull request, and going on after a stop. Built, also for a later result. Tested against a folder as the place and a stand-in for `gh`, so no test reaches GitHub.
4. The page: a card in the task that shows all of it before the tap, and how it went after it. Built, and tested against the mock only. Orchard's other work never makes the open card ask GitHub again. It does so when somebody opens it, taps "Look again", or when this task's result, its pull request or the project's place changed.
5. Merges by squash or rebase, and the state of the pull request. Built, and tested against the stand-in only.

## The first real pull request

**Done.** Orchard opened #259, #261, #263, #271 and #273 in its own repository, and all are merged. This was the plan for the first one:

Everything up to here ran against a folder and a stand-in for `gh`. So the first one goes to Orchard's own private repository, with the owner's tap, and somebody looks at this:

1. **Before the tap:** is the repository shown as private, and is the author the one that the owner expects?
2. **The answers of the real `gh`:** does a look end without a problem, and is the pull request found again by its branch? If something is missing, keep the exact text that Orchard shows.
3. **At GitHub:** one commit, with the ID that Orchard shows, the right author and time, and the same files with the same modes. The text looks as written, and closes no issue.
4. **After the merge:** with a merge commit the task says "Merged" by itself. After a squash with the branch removed, does `pulls/N/commits` still list our commit? Recognizing our pull request after a lost answer rests on that. After a squash or a rebase, is `merge_commit_sha` the commit in the base branch, and does the task say "Merged" within a minute? Step 5 rests on that.

## Questions for Drew

1. **One commit, or all saves of the agent?** Pick: one. Against it: the ID on GitHub is not the one that was accepted. Orchard keeps both, and the page shows them together.
2. **Whose name is on the commit?** Pick: the owner's, as in their other commits, with the agent named in the text. The address is then visible to whoever can read the repository, so the tap shows it.
