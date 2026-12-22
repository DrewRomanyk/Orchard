# MVP reviews

## Plan challenge by Neon (gemini-4-neon, high), before the Host was built

Read at `08cba06`. It found 21 problems, 17 of which had to change first. Two were tested on this Mac. The Lead accepted the following into the [plan](../proposals/mvp/README.md) and the [contract](../../web/src/api/types.ts).

| Finding | Change |
|---|---|
| A worker could replace its `.git` and have the Host run its code on the next save. Shared worktrees also reach Drew's repository. **Tested.** | Private clones, and Host git only through its own repository |
| Checks run code the worker may have edited, with the Host's rights | Clean copy, no network, no writes outside it |
| Tokens in arguments or environment are readable by other processes. **Tested.** | Private file |
| Sign-in, cookies, the event stream and host names were not specified | All pinned down |
| A crash between git and the database could lose or include edits silently | Commit, then database, then branch. Startup repairs. |
| A crash right after a process starts could leave an unknown agent running | A guard that waits for a go signal. Neon proposed a file lock. The guard needs no unsafe code and also ends the agent when the Host dies. |
| Two agents could loop without limit. The Lead rules contradicted the handoff rules. | A question ends the run. The count is on questions and is stored. A Lead that ended normally may be started again. |
| The Lead could hide the worker's words or sound like Drew | Original wording kept and readable, interpretations marked, notes visible |
| An old result could be accepted after a new approval. Work could not go back from review. | Results name their approval. Reopen. |
| Unfinished edits were not visible before Continue | Kept at the stop and readable |
| Checks had no output and could not run again. The base commit was not shown. | Added |
| Repeated and stale taps looked the same | Every change carries its own ID |

Not accepted: leaving extensions out of the MVP, because Drew asked for them.

## Packs and extensions by Neon, at `ff19bd7`

Verdict: request changes. Eleven findings, nine of them tested or reproduced. All accepted and sent back to the builder.

- **Must fix:** a check could hide an edit to a committed file, or leave a process running that edited files during the next check. A swapped link could make the pack loader read outside its folder.
- **Fix soon:** council reviewers got the organizer's instructions. The Lead's skill said that work continues while a question waits, which is false. Rust and the schemas disagreed on empty fields. A command given as text ran its first letter. Progress was still passed on after a failure.
- **Extra rule from the Lead:** the Host runs one check at a time, each on a freshly restored copy, so one check cannot prepare the result of another.
- **Result:** all eleven fixed at `7a191f9`, each with a failing test first. Extras found on the way: underlined headings and hidden characters are refused too, and a process that leaves its group with its output open now voids the run. Known limit: an edit that a check undoes before it ends is not noticed.

## Web client by Astra (gpt-6.3-astra, high), at `7aface0`

Verdict: request changes. All seven blockers were reproduced in Chrome on the production build.

- **The main one:** a button acted on the newest data, not on what the owner had read. If the screen changed during a tap, Start, Continue, Approve, Answer, Ask the Lead and Accept could apply to something else. The Host could not catch it, because the client sent the new values. The fix is to freeze what was shown for each decision and ask again if anything changes.
- **Also blocking:** old files shown under a new commit's name, a repeated form creating two projects, and design text after a code block that was not displayed.
- **Contract changes:** changes are asked for by exact commit and say what they compare. Accepting sends the check states as shown.
- **Tests:** three important rules could be removed without any test noticing.
- **Sound:** agent text stayed inert, nothing external loaded, double taps were suppressed, and answering or approving started nothing.

## Host access and MCP bridge by Astra (gpt-6.3-astra, high), at `21b3565`

Verdict: hold joining until four issues are fixed. Astra checked correctness, protocol behavior and evidence. It said plainly that it did **not** test the security as an attacker. That is still outstanding and goes to another model on the joined program.

| Finding | Severity | Change |
|---|---|---|
| A worker that finished could be told that nothing happened, if the Host stopped before replying | Must fix | The answer of a tool call is stored with the change and given again for the same call, also after the run ended |
| Cancelling a save let a later call overtake it | Must fix | Calls stay in order until the earlier one has settled |
| A restarted bridge forgets call IDs, so a repeated save counted twice | Must fix | Repeats are recognized by content: the same files are the same save, and asking or finishing happens once per run |
| Lead and budget settings from an old tab could overwrite newer ones | Must fix | Both name the setting that was on screen |
| Errors without the request's ID, tools still listed after the end, a limit missing from a published schema | Fix soon | Corrected |

## Runner by Neon (gemini-4-neon, high), at `16f2432`

Verdict: request changes. Seventeen findings, seven of them blocking, most reproduced on this Mac. All accepted.

- **Check sandbox:** checked code could read what is typed in Drew's open terminals and write to them. It could also leave data in shared memory for a later check.
- **Git:** accepting a result could run one command set in Drew's own repository configuration. Work in a replaced or unreadable submodule, or in a repository created inside a parent folder, could be deleted without being named. A rename that only changes case was lost.
- **Tools:** Claude Code's commands could read the home folder, although our own notes said they could not. A denied action in Antigravity counted as finished if the agent had said anything before. A project could point Antigravity's rule files at private files through links.
- **Sound:** no way was found to make the Host run code through the worker's folder. The save steps, the guard, the network block and the Codex limits held.

## Store and core by Astra (gpt-6.3-astra, high), at `3fb856f`

Verdict: request changes. Six blockers, all reproduced on real files. All accepted.

| Finding | Change |
|---|---|
| A correction or note could be stranded behind a result accepted at the same moment | It makes the undecided result outdated. The worker handles it and proposes again. |
| Repair could miss a worker whose start was still being written | Repair waits for writes in progress |
| A Lead with its own logins could restart after a usage limit without a look, although the accepted rule says it resumes only if Drew chose that | Only a Lead that ended normally may start again by itself. After a limit, a failure or a stop, Drew acts first. |
| The store could replace a stopped worker by itself, and that worker could start the Lead | No automatic replacement of a task's worker in the MVP. Only a worker Drew started can reach the Lead. |
| An overdue or no longer allowed question could still reach the Lead | Checked inside each transaction |
| Two options with the same label looked the same to the worker | The worker gets the chosen option with its consequence |

Also accepted: old taps that survived a change of assignment, wording, base commit, later results or check attempt, checks left running after a restart, and slow reads with thousands of rows.

**The comparison of design sections is not good enough to decide anything.** Reordered sections, headings inside comments and changed trailing spaces went unnoticed. In the MVP it only informs, because Drew approves every edit. It must be rewritten and reviewed before a Lead may pass small edits.

Astra generated 42 phase histories. All of them could move on, and none started from a wrong commit. It found no way for a Lead to decide or to give permission.

**Runner, result:** all seventeen fixed at `f29b9bd`. Automated reviews of the fixes found six more gaps, also closed. The second look by another model is still to come, with the joined program.

**Web client, result:** all findings fixed at `3589b6e`. The builder broke 55 rules on purpose, and a test catches each one. 119 browser tests pass at each of two sizes. A second look by another model comes with the joined program.

**Store and core, result:** all six blockers and the smaller findings are fixed at `b3b522f`. The builder broke 247 rules on purpose and every one is caught now.

## Final council on the joined program, at `a86d3fa`

### Correctness and experience by Astra (gpt-6.3-astra, high)

Verdict: **hold before owner use.** The full suite and both browser journeys passed. Seven of its twelve own probes against the real program failed.

| Must fix | Owner of the fix |
|---|---|
| The worker still cannot tell two options with the same name apart. The store kept the difference and the Host dropped it. | Host |
| A tap from an old screen can stop a worker, cancel a result or pass on a message that the owner never saw | Store, Host and client |
| Set-aside edits cannot be opened in the real client | Host and client |
| After a crash at one point, edits that were kept in a folder are no longer mentioned | Host |
| A Lead that never takes its question keeps running after the deadline | Store |
| The page says that the accepted commit is in the repository although adding it failed | Host and client |
| The log shows only the first 500 lines of a finished run | Client |

Fix soon: Orchard's own project cannot pass the checks we listed for it. The demo offers real accounts, and its script ignores the owner's answer. The README promises Windows.

Astra also corrected two of our own claims. The 33 kill points did not prove that each action happened exactly once, because the test compared sets. And a Lead does not only have its notes: it can read a copy of the project, and on Antigravity it can search the web.

What held up: approving and answering started nothing, a moved base was refused, the Lead could not decide, late saves were refused, and signing out cleared both tabs.

### Security by Neon (gemini-4-neon, high), as an attacker

Verdict: **do not use it on real or untrusted repositories yet.** Ten findings, five of them must-fix. Four of those were reproduced end to end.

| Must fix | What it allowed |
|---|---|
| A git hook with an unusual name in the owner's repository was not switched off | Accepting a result ran a command from a hostile repository as the owner |
| A check could leave a process behind that hides from the stop | It could change the files of the next check |
| Build output was shared between checks and saves of a phase | An earlier save could prepare a false pass for a later, clean one |
| A repository whose `.git` points elsewhere | Accepted branches were written into another repository |
| A Lead misled by text it reads | Its answer was not shown in full in the Inbox, its rewording of a decision was easy to miss, and on Antigravity it could send project text into a web search that the log did not show |

Fix soon: gaps in the Claude Code and Antigravity settings, limits against filling the disk or starting endless processes, two phase names that become the same branch, and one local program being able to use up the sign-in attempts.

What held up: every attempt from a web page failed, including rebinding, cross-site requests, framing, script injection and mixed credentials. A worker's token reached nothing beyond its own phase and role. The transactions around a crash held.

## Recheck after the fix round, at `2ad142e`

### Correctness and experience by Astra (gpt-6.3-astra, high)

Verdict: **still hold before owner use.** All 12 of its earlier probes pass now. Its new variations and a walk through the page found four problems and some wording.

| Must fix | What happens |
|---|---|
| False attribution | With a Lead chosen but not started by itself, the page says "The Lead asks" and "The Lead suggests" for a question that only the worker wrote. There is also no button to ask the Lead then. |
| Two taps from an old screen still work | A note for a stopped worker reaches the next one. Approving r1 works after r2 was saved in another tab. |
| Branch conflicts | The page contradicts itself. After a second acceptance, following its advice still does not deliver the accepted commit. |

Fix soon: a repeated "Try again" delivers other results too, the demo ignores a corrected Lead answer, and three contradictory or unclear texts.

What held up: set-aside edits, the crash that hid a kept folder, the Lead's deadline, long logs, the confirmed repository path, separate checks and unknown results, reworded questions, and the limits on evidence and feedback.

Not covered: the whole suite, all 33 kill points, real agents.

### Packs, readiness and takeover by Fable (claude-fable-5-2, high)

A fresh session of a Claude model, like the builders. It counts as a fresh read, not as an independent one.

- **Packs and extensions:** the fixes after Neon's review hold. Two small gaps remain: a template can hide a protected heading in a comment or a quote, and a stopped extension can hold up the next check for about 25 seconds.
- **Ready to build Orchard:** nearly. Reading only, no agent ran.

| Most effect | What a worker would meet |
|---|---|
| Checks | The skill asks for the full check, which cannot pass in a worker's sandbox |
| Council workflow | The second reviewer gets the first review in its brief, and nobody learns which account wrote what |
| Read-only phases | Only a short summary reaches the next phase, so options and recommendations get lost |
| Review | The brief does not name the commit to compare with |
| Design comparison | A changed Outcome shows no warning |

- **Taking over the code:** readable and well bounded. The documents were the weak part. Several described the time before the MVP. Its [reading order](../handoff.md#reading-order) is in the handoff.

### Security by Neon (gemini-4-neon, high), at `2ad142e`

Verdict: **ready for the owner's own trusted repositories. Still not for untrusted ones.** This verdict is about security only.

| Earlier finding | Now |
|---|---|
| Hook with an unusual name, leftover check process, shared build output, misled Lead, missing limits, packs and phase names, sign-in codes | Closed, each attacked again |
| Repository whose `.git` points elsewhere | The way in is closed. Some harmless links inside `.git` were still accepted. |
| Gaps in the agent tools' settings | Partly. Antigravity's helper tool `swarm` is not blocked. Claude Code is still untried. |
| Same-user hardening | Partly. Workers still talk to the Host over a local port and not a private socket. |

New, none of them blocking trusted repositories: files that a check makes undeletable, workers and checks can read the owner's shared package caches, a linked `.config` folder is followed, and the proof that the leash runs in a sandbox has a gap for accounts with a single process.

The new parts held: ending leftover processes cannot reach the owner's programs in a normal session, removal follows no links, and the repository route tells strangers nothing.

Not covered: real agents, the page in a browser (read only), filling the disk.

## Last look, at `4e66398`

### Correctness by Astra (gpt-6.3-astra, high): incomplete

**Astra gave no verdict.** OpenAI's safety filter stopped the run as possible security work. We did not send the same request again. The Lead saved what Astra had left behind and ran its reproductions.

- **Confirmed fixed:** all 21 repeated probes and 17 journeys passed, so the three must-fix items of the recheck are closed. In a fresh council, the second reviewer finds no trace of the first review.
- **New, seen by the Lead too:** a Start from an old screen still works after an earlier read-only result was replaced at the same commit. The next worker is then also handed evidence of the withdrawn result. After delivery under a second name, the phase still shows the first one.
- **Not reached:** a full reading of the difference, and most of the page.

The three new problems are fixed on `next`, each with a test that failed before: Start and Continue carry the earlier results on screen, evidence counts for one attempt only, and the phase shows the branch that holds its work.

### Security of the newest fixes by Neon (gemini-4-neon, high)

Verdict: **still fine for the owner's own trusted repositories, no must-fix.** Still not for untrusted ones.

- **Closed:** a linked `.config`, Antigravity's list of tools, links inside `.git`, and the second proof of the sandbox.
- **Fix soon:** checks can read Homebrew's settings and data folders. Undoing locks also reaches a file outside through a hard link and removes its access list. One kind of locked file still cannot be removed. The brief does not say that an earlier worker's words are only claims.
- **Small:** branch names are compared with case although the disk ignores it, and two loose patterns.
- **Held:** the new routes start no paid run without a tap or the chosen setting. A second branch name cannot overwrite, move or delete a branch of the owner.

Its findings are fixed too, except one kind of locked file, which the [runner's notes](../../crates/runner/README.md) describe.

Not covered: real agents, the page in a browser.

## Final check of what an owner sees, at `9d11378`

**Reviewer:** GPT-6.3 Astra, high reasoning. It ran the demo and stand-in journeys at desktop and phone size, and was not asked about security.

**Verdict:** yes, the owner may use it on their own repository for small, supervised tasks. Look at the result's exact commit, look at the branch in Git before merging, and correct the Lead's answers before accepting.

All five new behaviours it was asked to try passed: an outdated Start is refused, the next brief has only the new claims, the second branch name is shown and kept, a worker's question is shown as the worker's, and a refused call ends with the right words.

It reproduced four problems:

| Severity | Problem |
|---|---|
| High | An older check failure reached the next worker with the output of the newer, passing run, and without its commit |
| High | A crash in the middle of accepting could lose the branch name the owner chose, and make two branches for one result |
| Medium | "Your repository has it as the branch" stays on the page after the owner renames that branch |
| Medium | "Correct this" is offered after the phase was accepted, and then refused |

It also found a finished phase confusing that still said "Waiting for the next worker".

**Not checked:** real agents, other browsers, a real phone.

## Second look at those four fixes, at `690456b`

**Reviewer:** Gemini 4 Neon, high. Astra was asked first and could not: OpenAI's usage limit was reached.

**Verdict:** all four problems are closed. Nothing new must be fixed before the owner uses it on their own trusted repositories. Neon ran the check messages in seven orders of events, the interrupted accept with both names, and the page at desktop and phone size.

| Severity | Finding | State |
|---|---|---|
| Medium | A failed check that passes on a re-run after the phase was accepted is still shown as failed there, and told to the next worker after a reopen | Fixed, with a test that failed before |
| Medium | A database from before the fix opens, then answers with an error | Open. Data of older versions is not supported yet. |
| Low | After a crash during "Try again" with the same name, the page can say "failed" until the restarted Host has looked | Open |
| Low | If two phases save the same commit, the second worker is not told a check result that already exists. The page shows it. | Open |
| Low | Replaced check messages stay in the database, and one `take_messages` can miss a result that arrives at that very moment. The next one has it. | Open |
| Low | A branch folder named `orchard-` in the owner's repository blocks choosing the other name | Open |

**Not checked:** real agents, other browsers, a real phone, the full suite.

## Astra's own second look, at `690456b`

**Reviewer:** GPT-6.3 Astra, high. It came in after OpenAI's limit had reset, so Neon's look above stays as it was.

**Verdict:** still yes, for small, supervised tasks, with more confidence. Its four findings and the confusing finished phase all passed their original tests. It ran them in Chrome at desktop and phone size, and read the whole change.

| Severity | Finding | State |
|---|---|---|
| Medium | A check run again after the phase was accepted could leave the earlier result waiting for the next worker | Was fixed at `ec31365`, after the commit it read. The test now covers both directions. |
| Low | If the Host finds the branch of an interrupted accept and cannot write that down, a second name could still be chosen | Fixed. A test reproduced it first. |

**Not checked:** real agents, the full suite.
