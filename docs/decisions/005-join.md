# 005 · What happens in which order

Decided while joining the MVP Host, not yet accepted by Drew. What the parts promise together, and the order that keeps the promise when the Host dies in between.

**The promise.** The owner approves one exact design and accepts one exact commit. Any process can die at any point without losing a message, repeating an action or widening what was approved. It is broken if a worker approves, accepts or starts anything, if a stopped worker still saves, if a tap applies to something that was not on screen, or if edits are lost or included in silence.

- **The status of a phase is worked out from facts** in `core`. Nothing stores it.
- **A worker never shares git with the owner.** The Host reads its files through a repository and index of its own, with hooks and filters off, because the worker could have replaced its `.git`.
- **The Host makes each commit.** Edits after the last save are kept under `refs/orchard/aside/<phase>/<run>` once the worker is surely stopped. The next one starts from the last save.
- **Asking or finishing ends the run,** in one transaction with the save.
- **A new approval stops work on the old design** and outdates results that nobody decided. A finished phase stays done and says for which revision. A reopened one holds the later ones until it is accepted again.

## The database decides, git and processes follow

Each step leaves something that the next start can recognize and finish.

| Step | Order |
|---|---|
| Start or continue | Worker in the store, private copy, guard, the guard's process group in the store, then the agent |
| Save, ask, finish | Commit object, then the save with its receipt, then the branch in Orchard's copy |
| End | Ending in the store, which cuts the run off. Then the process is confirmed gone, its edits are set aside, that is recorded, and the folder goes. |
| Accept | Decision in the store, then the branch in the owner's repository, then a record that it is there. Orchard tries again every minute until it is. |
| Check | Attempt in the store, then new folders and a fresh copy, then everything it started is ended and the folders go, then the result. A new start first ends what an unfinished one left, and then runs it again. |

A start of the Host finishes these for the last one before it listens or starts any agent. A lock on the data folder keeps a second Host away. The [journey](../../journeys/killed-host.rs) kills the Host between all of these.

## A tap means what was on screen

Every tap of the owner carries what it rests on, and the store compares that with the present in the transaction that makes the change. If any of it differs, nothing happens and the page says so. Three councils found a tap without this, so the rule is a table. A test compares it with the router and with the body of each route, and [a journey](../../journeys/what-is-told.rs) sends every field of the second column wrong once.

| Tap | Compared | The owner's own words and choices |
|---|---|---|
| `POST /api/projects` | `git` | `name` `repo` `base` `checks` `howToTry` |
| `POST /api/projects/:id/settings` | `was` | `name` `base` `checks` |
| `POST /api/projects/:id/priority` | `was` | `priority` |
| `POST /api/projects/:id/identity` | `was` | `identity` |
| `POST /api/projects/:id/upstream` | `was` | `upstream` |
| `POST /api/projects/:id/how-to-try` | `was` | `howToTry` |
| `POST /api/projects/:id/accepts` | `was` `fingerprint` `leadAccountId` | `workflow` `phases` |
| `POST /api/projects/:id/accepts/take-back` | `numbers` | |
| `POST /api/projects/:id/rules` | `number` `shown` | `kindId` `action` `taskId` `artifactId` `who` `conditions` `when` `again` `input` `everyHours` |
| `POST /api/projects/:id/rules/end` | | |
| `POST /api/projects/:id/may-create` | `number` `says` `shown` | `who` `draft` `words` |
| `POST /api/projects/:id/pause` | `newest` | `stops`, which has to name every worker that runs, or is absent |
| `POST /api/projects/:id/go-on` | `pause` `starts` | |
| `POST /api/projects/:id/archive` | `newest` `openTasks` `pullRequests` `waitedForBy` | `stops`, which has to name every worker that runs |
| `POST /api/projects/:id/bring-back` | `pause` | |
| `POST /api/projects/:id/delete` | `pause` `name` `onlyHere` | |
| `POST /api/tasks/:id/go-on` | `pause` `pace` | |
| `POST /api/tasks/:id/hold` | `pause` `pace` | |
| `POST /api/projects/:id/trials` | `newest` | `check` `base` |
| `POST /api/projects/:id/trials/stop` | `trialId` | |
| `POST /api/projects/:id/tasks` | `fingerprint` | `title` `outcome` `workflow` `design`, `initiative` if it belongs to one, which has to be an open one of this project, and `draft` or `thread` if they began with one. A draft still has to wait then, and a thread stays. |
| `POST /api/projects/:id/reviews` | `look` `id` `version` `design` `signedIn` `pause` | `checks`, of those that the look offered, `accountId` `asks` |
| `POST /api/projects/:id/agent` | `was` | `agent` |
| `POST /api/projects/:id/lead` | `was` `working` | `accountId` `startsItself` `asks` |
| `POST /api/projects/:id/lead/stop` | `generation` | |
| `POST /api/projects/:id/lead/refresh` | `generation` `working` `newest` `mark` | |
| `POST /api/projects/:id/lead/messages` | `accountId` `generation` `working` `newest` `mark` `about` | `text`, `thread` with the last message of it on screen, `draft` of a connected tool, which still has to wait, `initiative` that the wish is for, which has to be an open one of this project, and `signedIn` and `pause`, which are compared only if the Lead was not at work |
| `POST /api/beginnings` | `accountId` `signedIn` `pause`, and that a project named by `projectId` has no Lead | `projectId`, or `project` with the name and the folder of a new one. `text` `thread` `draft` `initiative` as above, `newInitiative` and `asks` |
| `POST /api/projects/:id/lead/messages/change` | `message` `was` | `text` |
| `POST /api/projects/:id/proposals/accept` | `proposal` `base` `flags` `startsFrom` `usual` `pause` | `tries`, `leaves` for the tasks left out of the list that is compared already, and `starts`, which also carries the tool of each account on screen and who was signed in |
| `POST /api/projects/:id/proposals/decline` | `proposal` | |
| `POST /api/tasks/:id/design` | `after` | `text` |
| `POST /api/tasks/:id/approve` | `newest` `publication` `plan` `closes` `stops` `outdates` `leftOut` `startsItself` `rollouts` | `revision` |
| `POST /api/tasks/:id/rollouts` | `publication` `revision` `rollouts` | |
| `POST /api/rollouts/:id` | `asks` `shown` | `does`. A pause and "off" carry neither and count from an old page as well. |
| `POST /api/tasks/:id/start-by-itself` | `publication` `newest` `plan` `phases` `before` `signedIn` `pause` `pace` `startsFrom` | `accountId` `asks` `tries` |
| `POST /api/tasks/:id/ask-first` | `number` | |
| `POST /api/tasks/:id/checks` | `checks` `was` | |
| `POST /api/phases/:id/start` | `signedIn` `publication` `plan` `generation` `baseCommit` `earlier` `waiting` `pause` `pace` | `accountId` `asks` `keep` |
| `POST /api/phases/:id/continue` | `signedIn` `publication` `plan` `generation` `baseCommit` `earlier` `waiting` `save` `setAside` `newerBase` `pause` `pace` | `accountId` `asks` |
| `POST /api/phases/:id/stop` | `generation` | |
| `POST /api/phases/:id/ask-at-limit` | `generation` | |
| `POST /api/phases/:id/notes` | `publication` `generation` `working` `outdates` | `text` |
| `POST /api/phases/:id/notes/change` | `message` `was` `publication` | `text` |
| `POST /api/phases/:id/result` | `resultId` `commit` `publication` `checks` `continues` `sends` | `decision` `despiteChecks` `note` |
| `POST /api/phases/:id/result/take` | `resultId` | |
| `POST /api/phases/:id/preview` | `resultId` `commit` `howToTry` `newest` | |
| `POST /api/previews/stop` | `previewId` | |
| `POST /api/phases/:id/reopen` | `resultId` `publication` `undoes` `closes` `saves` `opens` `leftOut` | `note` |
| `POST /api/phases/:id/branch` | `resultId` `branch` | |
| `POST /api/phases/:id/checks` | `commit` `checks` | |
| `POST /api/phases/:id/checks/stop` | `commit` `name` `attempt` | |
| `POST /api/requests/:id/answer` | `version` `publication` `generation` `working` `outdates` `continues` `more` | `wording` `responseId` `note` |
| `POST /api/requests/:id/take` | `version` | |
| `POST /api/requests/:id/ask-lead` | `version` `accountId` `signedIn` `generation` `working` `waiting` | `pause`, which is compared only if the Lead was not at work |
| `POST /api/accounts/:id/budget` | `was` | `budget` |
| `POST /api/accounts/:id/starts` | `byUse` | `starts` |
| `POST /api/accounts/:id/at-limit` | `number` `holds`, and in `then` who is signed in to the account and to the one that goes on | the rest of `then` |
| `POST /api/accounts/:id/keeps` | `was` | `percent` |
| `POST /api/accounts/:id/favorite` | | `model` `isFavorite` |
| `POST /api/accounts/:id/risk` | `number` | `accept` |
| `POST /api/accounts/:id/lost` | `run` | |
| `POST /api/plugins/:id/agree` | `needs` | |
| `POST /api/plugins/:id/accounts` | `theirs` `shown` | |
| `POST /api/plugins/:id/take-back` | `at` | `stops`, which has to name every worker that is at work there |
| `POST /api/accounts/:id/take-back` | `at` | `stops`, the same |
| `POST /api/kinds` | | `folder` |
| `POST /api/kinds/:kind/take-out` | `shown` `uses` | |
| `POST /api/kinds/:kind/agree` | `shown` `override` | |
| `POST /api/kinds/:kind/take-back` | `at` | |
| `POST /api/kinds/:kind/override/look` | | `text` |
| `POST /api/kinds/:kind/override` | `after` `files` | `text` |
| `POST /api/kinds/:kind/override/remove` | `after` `files` | |
| `POST /api/kinds/:kind/people` | | `person` `name` `choose` |
| `POST /api/artifacts` | `byItself` | `kindId` `theirs` `taskId` `role` `wants` `phaseId`, and `place`, which the first reading is compared with |
| `POST /api/artifacts/:id/seen` | | `newest`, which only ever goes up |
| `POST /api/artifacts/:id/look` | | |
| `POST /api/artifacts/:id/place` | `place` `byItself` | |
| `POST /api/artifacts/:id/act` | `version` `reading` `shown` `proposal` `againOf` `retryOf` | `action` `input` |
| `POST /api/actions/:id/decline` | | |
| `POST /api/actions/:id/settle` | | `happened` |
| `POST /api/links/:id` | `number` `byItself` | `role` `wants` `phaseId` |
| `POST /api/links/:id/unlink` | `number` | |
| `POST /api/links/:id/news` | | `news`, each by its ID, and what is left out goes on waiting. `send` |
| `POST /api/threads` | `signedIn` `git` `commit` | `text` `accountId` `asks` `folder` |
| `POST /api/threads/:id/messages` | `generation` `working` `newest` | `text` `accountId` `asks`, and `signedIn`, which is compared only if no agent was at work |
| `POST /api/threads/:id/messages/change` | `message` `was` | `text` |
| `POST /api/threads/:id/stop` | `generation` | |
| `POST /api/threads/:id/seen` | | `newest`, which only ever goes up |
| `POST /api/threads/:id/away` | `generation` `working` `newest` | `away`, and `until` if it shall come back by itself |
| `POST /api/readers` | | `name` |
| `POST /api/readers/:id/take-back` | | |
| `POST /api/readers/:id/drafts` | `choice` | `allow` |
| `POST /api/drafts/:id/opened` | | |
| `POST /api/drafts/:id/throw-away` | | |
| `POST /api/inbox/sorted` | | `sorted` |
| `POST /api/inbox/looked-at` | | `questions`, and the Lead has to have answered each of them |
| `POST /api/accounts/:id/ask` | | |
| `POST /api/projects/:id/initiatives` | | `name` `goal` `reachedWhen` `wantedBy` |
| `POST /api/initiatives/:id` | `version` | `name` `goal` `reachedWhen` `wantedBy` |
| `POST /api/initiatives/:id/complete` | `version` `results` `open` `unchecked` `waitedForBy` | |
| `POST /api/initiatives/:id/reopen` | `version` | |
| `POST /api/initiatives/:id/priority` | `was` | `priority` |
| `POST /api/tasks/:id/initiative` | `was` | `initiativeId` |
| `POST /api/tasks/:id/priority` | `was` | `priority` |
| `POST /api/tasks/:id/waits` | `version` | `flag` `waits` |
| `POST /api/tasks/:id/points` | `resultId` `flag` `newest` | `point` `reached` `note` |
| `POST /api/tasks/:id/drop` | `publication` `resultId` `stops` `waitedForBy` | `note` |
| `POST /api/tasks/:id/take-up` | `publication` `resultId` `opens` | |
| `POST /api/tasks/:id/leave-out` | `rest` | |
| `POST /api/tasks/:id/bring-back` | `leftOut` | |
| `POST /api/tasks/:id/pull-request` | `sends` `instead` `wish` | `title` `text` `draft` |
| `POST /api/tasks/:id/wish/decline` | `wish` | |
| `POST /api/tasks/:id/wish/put-away` | `wish` | |
| `POST /api/tasks/:id/wish/let-rule-count` | `no` `rule` | |
| `POST /api/tasks/:id/pull-request/finish` | `shown` | `byItself`, which is compared only if rules of a kind count for it once it is there |
| `POST /api/tasks/:id/pull-request/leave` | `shown` `problem` | |

- **The Host compares what the store cannot see:** `signedIn`, `sends`, `problem`, `git`, `fingerprint`, `branch` and the first phase's `baseCommit`.
- **`rollouts` is what the owner read of each flag that Orchard shall move:** its sentence, a mark of what its kind does, and `before`, a mark of the last right for this flag in the task with how it ended, what the flag rests on and whether an answer is lost. The store compares `before` in the transaction of the approval. An approval without it gives no right for a flag, whatever the design asks for. `shown` in a tap on such a flag is a mark of the pause, of the newest step, of who has the flag and of whether it has to be off.
- **`plan` is the version of a task's flag and waits,** and `open` and `unchecked` carry [everything known about each task](../../contracts/initiative/README.md#completing-with-open-tasks). `earlier` are the IDs of the accepted results that this phase may know, because a review leaves no files and a replaced result can have the same commit.
- **`signedIn` is a mark of a person and shows nobody.** The Host asks the tool first and then compares, so a tap is for whoever was signed in on that screen. It is absent if the tool does not say. Two people whom a tool names in no way, such as by an address or a team, look the same. On an account of a plugin it is a mark of the owner's confirmation.
- **`sends` in a decision about a result is the whole tap of a pull request,** compared before anything is accepted. `GET /api/tasks/:id/pull-request?result=` says what it would be while the result still waits. If anything differs, nothing is accepted and nothing is sent.
- **Not compared, because nobody decides them:** how the checks of an earlier result ended, which commands this computer has, and what an account may spend, which the store applies to every start.
- **What only the owner can change does not take back their approval.** If they change the base branch or a flag that a list waits for, the approval to start by itself stays, because that is a later choice of the same person.

## Branches

**A branch of somebody else stays as it is.** Orchard makes its branch if there is none, and moves it only from the commit that Orchard left there. If something is in the way, the owner can clear it, or have the commit added under `orchard-<task>-<phase>-<result>`. From then on that branch holds the phase's work.

**One result never gets two branches, also if the Host dies.** The chosen name is stored with the tap, before git is touched. Before a tap changes the name, the Host looks whether git has the commit under the last one.

**A project is one repository, not one folder.** A `.git` file or link can lead to any repository on the computer. The owner sees the real path before connecting it, and Orchard compares it before every read and every branch.

## Runs

- **The guard ends last,** because after it nobody can tell the run's programs from strangers. On Linux only the guard ends a run. If something killed it, the Host names what may be left, ends none of it, and starts no other worker for that phase until it is gone or the computer started again. Ending all could close the owner's own programs, and going on could put two workers in one folder.
- **A worker cannot finish past a message it never got.** Saving is never refused for this.
- **Orchard starts no worker by itself, unless the owner [approved exactly that](003-dispatch.md#what-the-owner-approved-beforehand)** or [chose it for a limit](003-dispatch.md#when-the-limit-of-a-plan-is-reached).
- **A brief holds only what the workflow lets its phase know,** as `earlierResults` says. If the task's copy of it cannot be read, nothing starts, because half of one could show the second reviewer the first review.
- **Evidence counts for one attempt.** An attempt ends when its result no longer stands. What was attached before says nothing about the next result, even at the same commit. `attempt_saves` in the [store](../../crates/store/src/schema.sql) is the only place with this rule.
- **A run that never read its brief ends as failed,** with "The agent never reached Orchard."
- **At a usage limit only the owner starts something anyway,** or [what they chose for it](003-dispatch.md#when-the-limit-of-a-plan-is-reached). An account counts as at its limit until the time that the tool named, or for an hour, which is a guess, or until a later run on it finishes, unless that one had the lighter model. A Lead does not start by itself then, and its questions go to the owner.

**Whoever changes something waits in one line.** SQLite has no line to wait in, so on a busy computer a run could lose its result ([issue 149](https://github.com/DrewRomanyk/Orchard/issues/149)). The [store](../../crates/store/src/lib.rs) has one connection for writing. A request waits up to 45 seconds, then hears that Orchard is too busy, and `orchard mcp` makes the same call again, with the same ID.

## Checks

- **No check reaches the next one.** Every try gets folders of its own, so a check builds from nothing each time. The code in it comes from an agent, and one that can leave something for the next check can decide its result. If nobody can say that everything a check started has ended, it has no result.
- **A stopped check is cancelled,** also if it passed at that very moment. The end of its output says how far it came and never makes a result. Accepting without it needs the same extra word as after a failure.

**The demo is the real thing with another agent.** `--demo` plays [the story](../../crates/host/demo/story.json) of Ridgeline, a made-up company, through the Host's own operations, in a folder of its own. Local programs stand in for GitHub, Jira and Slack. Its accounts have the names and plans of real tools, because "Stand-in" told the owner nothing (2026-12-25). Behind each is a [script](../../crates/host/demo/agents), and only the banner says so. The browser tests begin with [a part of the same story](../../crates/host/examples/prepare.rs) and one account "Stand-in".

## Where a test runs

**Linux runs every test, and a Mac only those that can differ there.** The owner decided this on 2026-12-26, because a second whole run on the Mac took 22 minutes and mostly repeated the first.

- **A joint commit needs both results,** of the whole on Linux and of the Mac's part on a Mac. Each result carries the name of what ran, so a part never counts as the whole.
- **The mark stands at the test,** because a list elsewhere is forgotten. [`on-a-mac.mjs`](../../scripts/on-a-mac.mjs) reads it. A test that would run nowhere without it fails the repository check.
- **The price:** a fault that only a Mac shows in a test without the mark is seen by the whole run on a Mac, once a night, and not before the merge.

## After a repair

**A joint commit that was repaired runs only what failed and what the repair can reach.** The owner decided this on 2026-12-26, because five repairs of one line each had cost an evening of whole runs. [First tasks](../first-tasks/README.md#after-a-repair) says how to use it.

- **Each step names the commit where it really ran,** and is compared with that one, never with a result that only took it over. So a chain of results cannot lose a change on its way.
- **`merge` looks at that commit too.** It takes a step only if the result there says that it ran on that very commit and passed. A step that failed, did not run or stands in no result stops the merge.
- **A program counts only if its report names it.** A good exit code is not enough, and if nobody can tell which tests failed, all of that step did.
- **The price:** the table of what a file can reach has to be right, where before a hole in it only made `--changed` weaker. The whole run on a Mac each night finds one that is wrong, after the merge.

## A test that failed once

**A test that failed in a whole check runs again, beside itself, once everything else has ended.** One of the page also runs once more with its whole file in one process, because the test before it can be the cause. Drew asked for this on 2026-12-27, after six joint checks in a row had failed, mostly from tests that were old or failed by chance. If one try fails, hangs or does not run, the failure is real, and the report says so first. If all pass, a joint check into `next` may pass, and it never says only "passed". It says "passed, with 1 test that failed once", with its first error. `join.mjs merge` opens the issue of the test before it merges, and says the same at the pull request. [First tasks](../first-tasks/README.md#a-test-that-failed-once) says how to use it.

**It stays red, although all tries passed,**

- for a safety test: the closed room, the closed frame, a stranger's text, gateways, rights, signing in, what a tap decides or starts, saved data and going back. [`chance.mjs`](../../scripts/chance.mjs) names the few files that hold none, which are about looks, focus and finding one's way, and its test names them again. So a new file is about safety until somebody says otherwise twice. Every test in Rust and every one against the real Host is;
- for a test that the change brings, changes or stands near to: through its own file, what it is made of, or a part of the page with its name. A file that the table of `--changed` does not know, and any script, holds every test;
- if the test failed by chance before: in this joint change, in another one with a pull request of this one, or with an issue that is still open. If nobody can read the issues, none may;
- if it failed on both screens or on both computers, because that is not once;
- if more than three tests failed by chance, because then something bigger is wrong;
- in every check that is not a joint one, such as that of `next`, the nightly one and whatever leads to `main`.

**Why this weakens no test.** Each test asks for what it asked for before, and its failure is never lost: it stands in the report, in an issue with two days to repair it, and at the pull request. Before this, whoever checked the same commit again got a plain pass, and nobody heard of the failure. Now that report names what failed in the check before. A test is repaired or designed anew. It is removed only if another one covers the same rule, and the text names that one.

- **The price:** a real fault that a change brings only now and then can pass once, if it shows only in a page test that the change does not stand near to. Its second failure stops every joint check. By the table of `--changed` instead, each of seven whole checks that day could reach every test, so no failure could ever have been chance.
- **What the tries cannot see:** a test that fails each time because of another file of tests that ran before it in the same process.
- **The rules hold for whoever merges with `join.mjs`.** The button at GitHub opens no issue, and whoever takes the label off an issue lifts what it holds. So does whoever deletes the branch of a joint change that never had a pull request. A joint change that changes these scripts is checked by its own version of them, as with every other rule of a check.
- **The tries are weaker than a busy check.** Many tests fail only under load, and the copies are all the load there is. So the report gives the load of both, and says if the tries had it easier.
- **A repair and a second check are still the way on from a red one.** A second check of the same commit runs what failed, as before, and can pass. It then says what had failed.
- **A job of GitHub may read the issues and not write them.** That right would also let it close and change every issue. So `join.mjs` writes them, with the sign-in of whoever merges.

## A quick check on a branch

**A branch gets the tests that are likeliest to fail, and the joint change gets all of them before it merges.** Drew asked for this on 2026-12-27. Until then a branch ran everything that its change could reach, which took 10 to 41 minutes that day, and the joint check ran it all again.

- **A branch always gets the tests that guard what it touches,** however unlikely they are to fail. What nobody knows gets every guard. Six programs of guards take five to eight minutes of work each and wait for the joint check. The quick check says so.
- **It ends after some ten minutes,** also with a change that touches much. On 2026-12-28 five of eight took 17 to 39, one of them 28 for repeats alone. So what the change itself touched comes first, and the rest only as far as the time goes, by what each test took on that computer. The train still runs all of it.
- **It never says "passed" of something that did not run.** It names what found no time, with counts, and how many new tests it repeated. If a test that the change itself touched did not even run once, it is red, because then it said too little about the change.
- **Of the last ten faults** that a check found by that day, this one would surely find seven where they came from, and two more if Cargo builds quickly. One, in `run-in-a-room`, only the joint check finds.
- **A pass is no permission,** and its status says that. `join.mjs merge` asks for the whole, as before.
- **The price:** a failure of a test far from the change is found only after the joining, where it holds up the others too. The report then says whether it is real, and which test it was.

**New and altered tests repeat, and no longer the whole file they stand in.** A joint check on 2026-12-27 ran 339 page tests ten times for that, in 21 of its 36 minutes. Joining had altered 26. The branch repeats what it brings. But none of the pull requests joined that day had a good check of its own, so nobody had repeated their tests, and no report said so. A joint check now makes up for that as far as 40 tests go, which is some five minutes, and names the rest. New tests come first and those that only use something changed last, because the first are likeliest to fail now and then. It could repeat all of them, but for that joint change this would have been more than a thousand tests, ten times each.

**Nothing else merges while `next` is really red,** because then nobody can tell whose failure it is. A joint change that contains the red commit and passed the whole gets through if whoever merges says how it repairs that. A pass alone is not enough: a fault that shows only now and then can pass too.

## One check at a time

**On Linux one whole check runs at a time, and builders share what it leaves.** A joint check took 22 to 27 minutes there, and agents that built beside it made tests come too late (2026-12-26). [First tasks](../first-tasks/README.md#the-lane) says how to use it.

- **A fixed part of the processors stays free.** With only a higher weight for the check, builders had nothing left while it ran.
- **A newer check of the same branch replaces the older one,** and that is neither a pass nor a failure. `join.mjs` writes nothing down then.
- **The kernel holds the lock and systemd knows what belongs to a check.** So one that is killed leaves neither behind, and the lane never stops anything by its name.
- **The page tests against a real Host belong to no side.** They came after the Rust tests, because both sides took about as long that way (1474 and 1443 s, 2026-12-28). Each time one side got faster, its processors would have stood idle at the end. Now the side that is free first takes them, once Cargo's build has ended. If that failed, they still run and build their Host themselves, so that one test that does not compile hides no other failure.
- **The page is built once before both sides start,** because a Host reads the built page while it starts, and a second build empties that folder.
- **The price:** the page tests and the Rust tests run at the same time, so a check needs a computer with 16 processors to be fast. With 10 processors the whole took 34 minutes and not 21, because there one side waits for the other.

## GitHub starts the checks

**A push starts its check, and an agent wakes only for the result.** Agents that started checks and waited for them cost a lot of usage (2026-12). The owner agreed to a runner of GitHub on Athena, their computer. [First tasks](../first-tasks/README.md#github-starts-the-checks) says how to use it.

- **Only what somebody pushed to this private repository runs there,** as the owner's user. So whoever may push can run anything on that computer, as every agent there already can. Today that is only the owner.
- **It is no sandbox.** What runs there can read what the owner can read, also their sign-ins, like a check that an agent starts there. Hiding those needs a user namespace, and then a check no longer sees the computer as Orchard does: a test of what the owner may start at once failed (2026-12-27). A second user or a virtual machine would be a wall, and needs root.
- **[`before-job.sh`](../../scripts/github/before-job.sh) looks before any code of the repository is fetched or run.** It refuses a public repository, a fork, another repository, another event and a full disk, and also when it cannot tell. If the repository is public, the runner stops for good. Of a workflow that names actions from elsewhere, GitHub's runner has downloaded those by then, and started none. A copy of it stands beside the runner, so no branch changes it by itself.
- **A refusal ends the process that would run the steps,** because GitHub runs a step with `if: always()` even after the look failed.
- **[The workflow](../../.github/workflows/check.yml) reads the contents and the issues, and writes statuses and checks,** and nothing else. It has no secret and no action from elsewhere. The name of a branch is only ever one argument of a program. The lane takes the job's token out of the environment of the check.
- **The status `Linux` at the commit is what counts:** success, failure, or error for no result. GitHub counts a job that was skipped as good, so none is skipped, and a draft that nobody checked gets a status that stays open. Its job ends green even so, because a job can neither end as neutral nor cancel itself without the right to do that to every run. Somebody took that mark for a pass on 2026-12-28. So `join.mjs make` joins only heads whose status names a check that ran, good or not. No status is required at GitHub, whose plan here has no such rule. A job that was refused, cancelled in the line or cut with the runner cannot write one. Then the job is failed or cancelled, and the status stays open or as an earlier check of the same commit left it.
- **It checks the commit that was pushed,** compared with where that left `next`, and not GitHub's own merge of both.
- **For a joint pull request it runs `join.mjs check`,** so a merge asks for exactly what it asked for before. Its details are the text of a check, because a job may write a comment only if it may also push.
- **A second runner is in a virtual machine of its own** on the owner's server (2026-12-27), with a user who is no administrator and no sign-in to anything. [`runner.sh`](../../scripts/github/runner.sh) says how to give it a token. Both have the same label, so whichever is free takes the next check, and one can be stopped while the other goes on. GitHub gives a runner one job at a time, and each computer has its own lane, so there is never more than one check on one. Pushes of the same branch still stop each other, on whatever computer they are.
- **The runner renews itself,** because GitHub gives an old one no more work. Only its first version was compared with a sum written down here.

**To stop it:** `systemctl --user disable --now orchard-checks`. That also ends a check that runs. To go on: `systemctl --user enable --now orchard-checks`. If the computer loses power during a check, GitHub gives the runner no work until it takes that job for lost, which took about ten minutes. **To remove it:** `scripts/github/runner.sh remove`, which also signs it off at GitHub. If the computer is gone, remove it in the repository's settings under Actions, Runners.

## Left open

- Checks have no network. On a Mac a test that opens a port needs [the owner's choice for that check](011-changing-checks.md#this-computers-own-network). A project's checks should be separate commands, so that one that cannot run here hides no other.
- Downloads that a check needs are put into `prepared/<project ID>` in the data folder by hand, laid out like `~/.cache`. [First tasks](../first-tasks/README.md) shows how.
- No test has a slow repository.
- If a Lead was running when the Host died, the owner has its questions after the next start.
