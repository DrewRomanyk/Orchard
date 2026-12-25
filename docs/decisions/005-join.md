# 005 · What happens in which order

Decided while joining the MVP Host, not yet accepted by Drew. This says what the parts promise together, the order that keeps the promise when the Host dies in between, and what was left open.

**The promise.** The owner approves one exact design and accepts one exact commit. Any process can die at any point without losing a message, repeating an action or widening what was approved. It is broken if a worker approves, accepts or starts anything, if a stopped worker still saves, if a tap applies to something that was not on screen, or if edits are lost or included in silence.

- **The status of a phase is worked out from facts** in `core`. Nothing stores it.
- **A worker never shares git with the owner.** It gets a clone of Orchard's own copy. The Host reads its files through a repository and index of its own, with hooks and filters off, and never runs git inside the worker's `.git`, because the worker could have replaced it.
- **The Host makes each commit.** Edits after the last save are kept under `refs/orchard/aside/<phase>/<run>` once the worker is surely stopped. The next one starts from the last save.
- **Asking or finishing ends the run,** in one transaction with the save. So a run asks at most one question.
- **A new approval stops work on the old design** and outdates results that nobody decided. A finished phase stays done and says for which revision.
- **A reopened phase** holds the later ones until it is accepted again.
- **A phase that only reads saves no files.** Its edits are set aside and shown.

**The database decides, git and processes follow.** Each step leaves something that the next start can recognize and finish.

| Step | Order |
|---|---|
| Start or continue | Worker in the store, private copy, guard, the guard's process group in the store, then the agent |
| Save, ask, finish | Commit object, then the save with its receipt, then the branch in Orchard's copy |
| End | Ending in the store, which cuts the run off. Then the process is confirmed gone, its edits are set aside, that is recorded, and the folder goes. |
| Accept | Decision in the store, then the branch in the owner's repository, then a record that it is there. Orchard tries again every minute until it is. |
| Check | Attempt in the store, then new folders and a fresh copy, then everything it started is ended and the folders go, then the result. A new start first ends what an unfinished one left, and then runs it again. |

A start of the Host finishes these for the last one before it starts any agent. It listens only after that. A lock on the data folder keeps a second Host away. The [journey](../../journeys/killed-host.rs) kills the Host between all of these.

**One change of the owner at a time.** The store compares what was on screen in its own transaction. The Host still takes these one after another, so that a worker the store just made is looked after before anyone can stop it.

**A tap means what was on screen.** Every tap of the owner carries what it rests on, and the store compares that with the present in the transaction that makes the change. If any of it differs, nothing happens and the page says so. Three councils found a tap without this, so the rule is a table now. A test compares it with the router and with the body of each route, and [a journey](../../journeys/what-is-told.rs) sends every field of the second column wrong once.

| Tap | Compared | The owner's own words and choices |
|---|---|---|
| `POST /api/projects` | `git` | `name` `repo` `base` `checks` |
| `POST /api/projects/:id/settings` | `was` | `name` `base` `checks` |
| `POST /api/projects/:id/upstream` | `was` | `upstream` |
| `POST /api/projects/:id/how-to-try` | `was` | `howToTry` |
| `POST /api/projects/:id/accepts` | `was` `fingerprint` `leadAccountId` | `workflow` `phases` |
| `POST /api/projects/:id/accepts/take-back` | `numbers` | |
| `POST /api/projects/:id/pause` | `newest` | `stops`, which has to name every worker that runs, or is absent |
| `POST /api/projects/:id/go-on` | `pause` `starts` | |
| `POST /api/tasks/:id/go-on` | `pause` `pace` | |
| `POST /api/tasks/:id/hold` | `pause` `pace` | |
| `POST /api/projects/:id/trials` | `newest` | `check` `base` |
| `POST /api/projects/:id/trials/stop` | `trialId` | |
| `POST /api/projects/:id/tasks` | `fingerprint` | `title` `outcome` `workflow` `design`, and `draft` or `thread` if they began with one. A draft still has to wait then, and a thread stays. |
| `POST /api/projects/:id/reviews` | `look` `id` `version` `design` `signedIn` `pause` | `checks`, of those that the look offered, `accountId` `asks` |
| `POST /api/projects/:id/lead` | `was` `working` | `accountId` `startsItself` `asks` |
| `POST /api/projects/:id/lead/stop` | `generation` | |
| `POST /api/projects/:id/lead/messages` | `accountId` `generation` `working` `newest` | `text` `reviewed`, `thread` with the last message of it on screen, and `signedIn` and `pause`, which are compared only if the Lead was not at work |
| `POST /api/projects/:id/proposals/accept` | `proposal` `base` `flags` | `starts`, which also carries the tool of each account on screen and who was signed in |
| `POST /api/projects/:id/proposals/decline` | `proposal` | |
| `POST /api/tasks/:id/design` | `after` | `text` |
| `POST /api/tasks/:id/approve` | `newest` `publication` `plan` `closes` `stops` `outdates` `leftOut` | `revision` `startsItself`, which also carries what the page knew about it |
| `POST /api/tasks/:id/start-by-itself` | `publication` `newest` `plan` `before` `signedIn` | `accountId` `phaseIds` `asks` |
| `POST /api/tasks/:id/ask-first` | `number` | |
| `POST /api/tasks/:id/checks` | `checks` `was` | |
| `POST /api/phases/:id/start` | `signedIn` `publication` `plan` `generation` `baseCommit` `earlier` `waiting` `pause` `pace` | `accountId` `asks` |
| `POST /api/phases/:id/continue` | `signedIn` `publication` `plan` `generation` `baseCommit` `earlier` `waiting` `save` `setAside` `newerBase` `pause` `pace` | `accountId` `asks` `reviewed` |
| `POST /api/phases/:id/stop` | `generation` | |
| `POST /api/phases/:id/notes` | `publication` `generation` `working` `outdates` | `text` |
| `POST /api/phases/:id/result` | `resultId` `commit` `publication` `checks` | `decision` `despiteChecks` `note` |
| `POST /api/phases/:id/result/take` | `resultId` | |
| `POST /api/phases/:id/preview` | `resultId` `commit` `howToTry` `newest` | |
| `POST /api/previews/stop` | `previewId` | |
| `POST /api/phases/:id/reopen` | `resultId` `publication` `undoes` `closes` `saves` `opens` `leftOut` | `note` |
| `POST /api/phases/:id/branch` | `resultId` `branch` | |
| `POST /api/phases/:id/checks` | `commit` `checks` | |
| `POST /api/phases/:id/checks/stop` | `commit` `name` `attempt` | |
| `POST /api/requests/:id/answer` | `version` `publication` `generation` `working` `outdates` | `wording` `responseId` `note` |
| `POST /api/requests/:id/take` | `version` | |
| `POST /api/requests/:id/ask-lead` | `version` `accountId` `signedIn` `generation` `working` `waiting` | `reviewed`, and `pause`, which is compared only if the Lead was not at work |
| `POST /api/accounts/:id/budget` | `was` | `budget` |
| `POST /api/accounts/:id/starts` | `byUse` | `starts` |
| `POST /api/accounts/:id/risk` | `number` | `accept` |
| `POST /api/plugins/:id/agree` | `needs` | |
| `POST /api/plugins/:id/accounts` | `theirs` `shown` | |
| `POST /api/plugins/:id/take-back` | `at` | `stops`, which has to name every worker that is at work there |
| `POST /api/accounts/:id/take-back` | `at` | `stops`, the same |
| `POST /api/threads` | `signedIn` `git` `commit` | `text` `accountId` `asks` `folder` |
| `POST /api/threads/:id/messages` | `generation` `working` `newest` | `text` `accountId` `asks` `reviewed`, and `signedIn`, which is compared only if no agent was at work |
| `POST /api/threads/:id/stop` | `generation` | |
| `POST /api/threads/:id/seen` | | `newest`, which only ever goes up |
| `POST /api/threads/:id/away` | `newest` | `away` |
| `POST /api/readers` | | `name` |
| `POST /api/readers/:id/take-back` | | |
| `POST /api/readers/:id/drafts` | `choice` | `allow` |
| `POST /api/drafts/:id/opened` | | |
| `POST /api/drafts/:id/throw-away` | | |
| `POST /api/accounts/:id/ask` | | |
| `POST /api/projects/:id/initiatives` | | `name` `goal` `reachedWhen` `wantedBy` |
| `POST /api/initiatives/:id` | `version` | `name` `goal` `reachedWhen` `wantedBy` |
| `POST /api/initiatives/:id/complete` | `version` `results` `open` `unchecked` `waitedForBy` | |
| `POST /api/initiatives/:id/reopen` | `version` | |
| `POST /api/tasks/:id/initiative` | `was` | `initiativeId` |
| `POST /api/tasks/:id/waits` | `version` | `flag` `waits` |
| `POST /api/tasks/:id/points` | `resultId` `flag` `newest` | `point` `reached` `note` |
| `POST /api/tasks/:id/drop` | `publication` `resultId` `stops` `waitedForBy` | `note` |
| `POST /api/tasks/:id/take-up` | `publication` `resultId` `opens` | |
| `POST /api/tasks/:id/leave-out` | `rest` | |
| `POST /api/tasks/:id/bring-back` | `leftOut` | |
| `POST /api/tasks/:id/pull-request` | `sends` `instead` | `title` `text` |
| `POST /api/tasks/:id/pull-request/finish` | `shown` | |
| `POST /api/tasks/:id/pull-request/leave` | `shown` `problem` | |

Seven of these are compared by the Host and not by the store: `signedIn` with what the tool said last, `sends` with everything that would be sent now, `problem` with the sentence that the page has now, `git` and the first phase's `baseCommit` with the repository itself, `fingerprint` with the pack on disk, and `branch` with the two names that the page offers. The owner's words go to one worker, so a note and an answer name the one on screen and whether it was at work. What an account may spend is not on the list, because the store applies the present setting to every start. `plan` is the version of a task's flag and waits, so the owner approves them with the design and starts nothing that waits for something else than what was shown. `open` and `unchecked` carry everything that was known about each task, as [the contract](../../contracts/initiative/README.md#completing-with-open-tasks) says. `waiting` leaves out the results of checks, which may come in at any time and never refuse a tap. Signing in and out carry nothing.

**`signedIn` is a mark of a person and shows nobody.** The page reads it with the account and sends it back with every tap that starts something, now or later. The Host asks the tool first and then compares. So a tap is for whoever was signed in on that screen, and not for somebody who signed in since. It is absent if the tool does not say. The start gets the mark of the tap and not the result of another look, so nobody who signs in during the tap is taken for the right person. A message or a question to a Lead at work starts nothing, so there it is not compared. Two people whom a tool names in no way, such as by an address or a team, look the same.

**On an account of a plugin `signedIn` is a mark of the confirmation.** The account's ID already stands for who is signed in there. Each time the owner confirms the account again the mark is another one, so a screen with the earlier details starts nothing. A confirmation and a start take turns in the Host, so none slips in between the comparison and the start.

**What only the owner can change does not take back their approval.** A tap compares the project's base branch and the flags that a list waits for. If one of them changes after the tap, the approval to start by itself stays, because that change is a later choice of the same person. The settings say so beside the branch. A Lead cannot change either. It can name another flag for a draft of its own only until another task waits for that flag. From then on Orchard asks the owner.

**What a worker is told is on that list too.** A brief holds the approved design, the earlier results, the last save and the messages, and the tap that starts the worker names each of them. `earlier` are the accepted results that the workflow lets this phase know. A review leaves no files, so a replaced result can have the same commit, and only its ID tells the two apart. The Host knows the workflow and compares the whole list. The store makes sure in its transaction that each of them still stands. The rest of a task never changes after it was made. Three things may differ from the screen, because nobody decides them: how the checks of an earlier result ended, which commands this computer has, and for a Lead the newest files of the project and Orchard's own skill.

**A branch of somebody else stays as it is.** Orchard makes its branch if there is none, also when it was there before and is gone, and moves it only from the commit that Orchard left there. Anything else in the way is named on the page. The owner can clear it and try again, or have the commit added under `orchard-<task>-<phase>-<result>`, a name that also works beside a branch called `orchard`. From then on that branch holds the phase's work. The page shows it, and the next accepted result of the phase moves it on. If something is in the way there too, that result can get another name of its own. If that one fails as well, the usual name is offered again. Trying again is about one result. The sweep every minute covers all of them, tries the name that was chosen last and never chooses another one. It and the taps take turns within a project, and each looks again when its turn comes.

**One result never gets two branches, also if the Host dies.** The chosen name is stored in the same change as the tap, before git is touched. The next Host tries exactly that name and counts it as done if the branch already has the commit. Git and the database cannot change together, so before a tap changes the name, the Host looks whether git has the commit under the last one. If it does, that is recorded and no other branch is made. If the repository cannot be read, the tap is refused and the name stays.

**The guard ends last.** An agent can leave programs running. If the guard ended with the agent and the Host died at that moment, the next Host could not tell those programs from strangers. So the guard stops them itself. If it cannot see them, it ends its whole group and itself. What the Host saw outside the group and could not stop is kept in the store and tried again. On a Mac, a program that detaches itself between two looks is not found.

**On Linux only the guard ends a run.** It takes in whatever detaches below it, so it is the only one that can find everything, and the Host asks it instead of ending it. If an agent keeps the guard from working, the Host ends what runs below it, but never the guard. If something killed the guard, nobody can tell its programs from the owner's any more. The Host then names what may be left, ends none of it, and starts no other worker for that phase until it is gone or the computer started again. Ending all of them could close the owner's own programs, and going on could put two workers in one folder.

**A worker cannot finish past a message it never got.** A note, an answer or a new approval that arrived a moment ago counts before the result. Saving is never refused for this.

**Orchard starts no worker by itself, unless the owner approved exactly that.** [Decision 003](003-dispatch.md#what-the-owner-approved-beforehand) says what such an approval covers. A question may start the Lead under the store's rule. After a stop, a failure or a usage limit, the owner decides.

**A brief holds only what the workflow lets its phase know.** `earlierResults` names the earlier phases, no field means all of them, and the task keeps the answer in its snapshot. A snapshot that cannot be read starts nothing, because half of one could show the second reviewer the first review. Each result comes with its account and tool, the commits it goes from and to, the checks and up to 12,000 characters of its worker's evidence, and it says how many claims did not fit. Orchard does not read yet which model a tool says that it used, so the model is always unknown so far. What the owner asked for is no proof of it.

**Evidence counts for one attempt.** An attempt of a phase ends with a result that no longer stands, because it was sent back or reopened, or because the owner's words or a new approval overtook it. What was attached to a save up to then says nothing about the next result, even if that has the same commit. A worker after it can attach the same again, once it saved. An attempt can have several workers, so what one attached before it asked a question still counts. `attempt_saves` in the [store](../../crates/store/src/schema.sql) is the only place with this rule. The brief, the page and the tool for attaching all use it. The owner still sees the older evidence, marked as outdated.

**A run that never read its brief says so.** An agent can talk and end well without Orchard's tools. Its run then ends as failed, with "The agent never reached Orchard." A call that Orchard refused counts as reached.

**Whoever changes something waits in one line.** SQLite lets one connection write at a time and has no line to wait in, so on a busy computer a run could lose its result while another run logged a lot ([issue 149](https://github.com/DrewRomanyk/Orchard/issues/149)). The [store](../../crates/store/src/lib.rs) has one connection for writing, and those for reading refuse to write. All changes of one request share 45 seconds of waiting, and then it is told that Orchard is too busy. `orchard mcp` makes the same call again for 2 minutes. Every try has the same ID, so it counts once. If an answer got lost, it goes on asking for another 2 minutes what became of the call, and "too busy" does not settle that. Each request of the agent has 12 minutes in all from the moment it arrives, also if it waits for another one first. What could not be answered in that time is not sent. The agent's own limit for a call is longer in every case. Orchard sets it for Codex and Antigravity, and Claude Code waits for hours by itself.

**No check reaches the next one.** Every try gets folders of its own that are removed afterwards, also build output. A check that builds therefore builds from nothing each time, which for Orchard's own Rust tests is about a minute and a half. We chose that because the code in a check comes from an agent, and one that can leave something for the next check can decide its result. If nobody can say that everything a check started has ended, it has no result, whatever it printed.

**A check that is ended early says how far it came.** While it runs, `run-checks` tells the end of its output, at most once a second and less often if there is much. If the owner stops it or it reaches the time limit, that text follows the reason, so the owner can see where a test hung. It can miss the last seconds of a check that prints all the time. It never makes a result.

**The owner can stop one check, and the project's others go on.** It then ends as cancelled, also if it passed at that very moment, so it is never a pass. Accepting without it needs the same extra word as after a failure, and the owner can run it again. The tap is not stored before the check has ended. If Orchard ends in between, the check starts over.

**A usage limit is shown, and only the owner starts something anyway.** An account counts as at its limit until the time that the tool named, or for an hour if it named none, which is a guess, or until a later run on it finishes or asks something. A limit can end early, so the Host still takes a start that the owner taps. A Lead does not start by itself on such an account, whoever used it up. Its questions go to the owner.

**A title has at most 200 characters and a design 100,000**, counted as a browser does. `web/src/api/generated.ts` has both numbers, so the page can say them before the tap. An older design that is longer still opens and can be corrected, but it cannot grow.

**A project is one repository, not one folder.** A `.git` file or link can lead to any repository on the computer. The owner sees the real path before connecting it and the tap carries it. Orchard compares it before every read and every branch, and refuses a folder that leads elsewhere now.

**The demo is the real thing with another agent.** `--demo` uses a temporary project and stand-ins that follow [scripts](../../crates/host/demo/scripts). They are shown as a stand-in everywhere. The account exists only with that option.

Left open:

- Checks have no network. On a Mac a test that opens a port fails there unless the owner [lets that check use this computer's own](011-changing-checks.md#this-computers-own-network). On Linux it can open one, because each check has a network of its own. A project's checks should be separate commands. Then one that cannot run here is visible and does not hide the others.
- Downloads that a check needs have to be put into `prepared/<project ID>` in the data folder by hand, laid out like `~/.cache`. [First tasks](../first-tasks/README.md) shows how for Orchard itself.
- That a slow repository keeps no other tap waiting follows from the code. No test has a slow repository.
- If a Lead was running when the Host died, the owner has its questions after the next start. A question whose Lead had not started yet stays with the Lead until its time is up, because a start of the Host starts nothing. The owner can answer it or ask the Lead meanwhile.
