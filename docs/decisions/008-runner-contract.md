# 008 · The contract between Orchard and what runs agents

Proposed, not accepted. It fills in the sketch in [decision 006](006-who-runs-agents.md). The contract is in [contracts/runner](../../contracts/runner/README.md). The Host starts and ends runs through it, and each start needs the owner's own tap. Tracked in [issue 3](https://github.com/DrewRomanyk/Orchard/issues/3). Different models reviewed it, and then its types in Rust. [The last part](#what-the-reviews-changed) says what each addition buys.

## What changed from the sketch

- **A start has two steps,** `prepare` and `go`. In between, Orchard stores that it is about to call `go`, once for each run.
- **There is no handle.** Orchard makes up the identity of a run before anything else happens, and gives the runner a folder for its notes. So no answer can be lost that Orchard would need later, and nothing has to be replaced.
- **There are no events to follow.** Each look gives the whole state, and only log lines can be missed.
- **`hint` replaces a free message.** It says that a message waits in Orchard, and cannot be taken for an answer.

## 1. Where the line runs

| | Orchard | Runner |
|---|---|---|
| Folder | Makes one for each run, writes the saves from it, keeps unsaved edits, removes it | Works in it. Makes no copy, worktree, branch or commit. |
| Notes | Gives a private folder for them, apart from the token, and keeps it until the run is settled | Writes down what it needs to find the run again. One call at a time owns them. |
| Orchard's tools | Writes the token's file, gives the command, ends the token with the run | Offers that command to this one agent |
| The owner's setup | Asks for `clean` or `owner`, as the project says | Does it or refuses |
| Sandbox | Asks for one or not. Checks have their own, outside this contract. | Puts it around the agent's commands, or refuses |
| Model and effort | Asks | Passes it on or refuses. Says which one answered, or that it does not know. |
| Accounts | Who may start what, budgets, and which account needs a tap ([003](003-dispatch.md)) | Signs in and pays. Gives each fixed profile an ID. The owner confirms it. |
| Questions of the product | Gives them to the Lead or the owner, stores the answer, sends it | Shows them, and brings back exactly that answer |
| Limits | Decides when to go on after one | Reports it with the reset, if known |
| Processes | Decides when to stop, and lets nobody take the place before then | Ends them and says what is left |

**What stays outside:** git, saves, checks with their sandbox and leash, budgets and the Lead's rules. A Lead is a run like any other, with its notes as the folder and the project as `readable`. The path, environment and program discovery stay inside the built-in runner. The stand-in of the demo learns its script from the Host by the run's identity, not through the contract.

### When the Host dies

| It dies | The next one knows | What it does |
|---|---|---|
| Before it stored that it calls `go` | That no agent can have started | It calls `stop` to clear up, and settles the run as lost without waiting for `nothing` |
| Around `go`, or while the agent works | The run, and its notes in `files` | It stops first, so that no agent works on without Orchard. Then it asks for the last lines for up to 30 seconds. The runner keeps what was `sent` until then. |
| While it stops | The same, with what the runner found so far | It calls `stop` until the answer lets it go on |
| After that | The store's own record | Edits and folder, as today |

The notes are beside the Host, so they survive an agent's machine that loses its data. They name their run and the installation of the product. Notes that are missing, torn or about something else lead to `unseen` and `unknown`, never to a guess.

### One owner of a run's notes

A `prepare` that ran out of time can still be at work when its repetition is done. If it then writes what it knows, the notes lead to the wrong session, and a stop says `nothing` beside a running agent. The review showed the same with two `go` and two `stop`.

So one process at a time owns a run, from reading the notes to the effect. A lock that the system frees when its process ends is enough, because the notes are always on Orchard's own disk. A call waits for it only briefly. The Host ends the process of a call that ran out of time, and anything that process started to act for it must end with it or keep the lock.

### What the owner confirms

An account ID stands for who is signed in, who pays and where the data goes, in one installation. A gateway that sends the same sign-in to another provider is another account with another ID. The runner looks at it again at `go`. We chose this over a revision beside the ID, because it needs no new field and an old yes cannot be read as a new one.

The budget belongs to whoever really pays. Orchard cannot tell from a new ID whether it is the same bill. So for now each new account starts without a budget, and the owner sets one. The first idea was to go on with the old budget.

### When the product itself asks something

An agent can use its product's own way to ask, instead of `request_help`. With `answer` in its list, a runner brings the question to Orchard and the answer back.

- The Host makes it a question like any other: to the Lead first, then to the owner. The product does not say what kind it is, so the Lead gets it as a clarification. It needs a basis for its answer, as today, and hands on whatever changes the product or the approved design. A Lead's own question goes to the owner.
- A permission goes to the owner only, whatever the product calls it.
- The Host stores the answer before it sends it. If the product no longer waits, the answer is `outdated`, and the page says that it did not arrive.
- Without `answer`, the page shows the question and says that it has to be answered in the product, and where.

### When a result races with the end

A runner can say `over` while the agent's last call to `finish_phase` is still on its way. This is a rule for the Host, not for runners:

1. `over` ends nothing by itself, and the token stays valid at first.
2. Three waits begin, each with a limit of its own:
   - **Calls on their way** get about 5 seconds to arrive. Then the token takes no new ones.
   - **Calls that arrived** are finished, however long the save is. The bridge gives an answer 5 minutes today, and that stays.
   - **The last lines** get about 30 seconds, and at most 4 MB of them are read. After either the Host keeps what it has and says in the log that the rest may be missing. Then it removes the run's notes, so it never asks for the rest again, and the runner may forget the run and remove what it made in its product. Nothing that the agent handed in is lost. If the agent works again meanwhile, the end does not count, and the Host goes back to `stop`.
3. Then it records the end in one transaction. The first lasting end counts: a result, a request for help, a stop by the owner, or the runner's word. Whatever comes later is refused and logged.

The log of one run holds 4 MB, and that is the same for a run of Orchard's own ([`room.rs`](../../crates/runner/src/room.rs)). After that one line says that the rest is left out, and the run goes on. The Host still asks for lines and moves `after` on. Two kinds of lines always go in: Orchard's own, such as why the run ended, and up to 2,000 that are `sent`. A run of Orchard's own that sends more is stopped. A plugin's run is not, and the log says that the rest is not shown.

If the Host cannot store lines, it does not move `after` on. The 30 seconds in which an agent may go on talking after it handed in stay as they are.

A stop by the owner does not wait. The same rule holds for the answer of a Lead.

## 2. What the built-in runner can promise

`nothing` is a promise about every process, and today's guard cannot give it. On a Mac it looks every two seconds and once more at the stop, and a process that hides from that is not found. Today's code calls that `confirmed`. In this contract it is `unknown`, because `detached`: all that was ever seen has ended, no start can follow, and something could have got away. While anything is known to live, `detached` is not allowed.

[Issue 36](https://github.com/DrewRomanyk/Orchard/issues/36) makes the gap smaller.

**Linux.** As a "child subreaper", the guard becomes the parent of everything that detaches below it. This was tried: a program that had detached twice, left the folder and cleared its environment was still found. It needs no rights and works inside a container. For an honest `nothing`, this is still missing:

- **The guard's own death.** The setting ends with it. Either everything below ends with the guard, or a second process or a mark in the notes shows that something may be left. Then the answer is `detached`.
- **An end to the search.** The guard has to look again after each round until nothing is below it. If new ones appear faster than it ends them, or one runs with rights it may not touch, the answer is `something`.
- **Work that was handed to somebody else.** A service that already ran can start a program for the agent: the user's service manager, Docker, a scheduler, a terminal server. It is never below the guard. So `nothing` needs a sandbox that closes the ways to them. With the owner's setup and no sandbox it stays `detached`.

A cgroup for each run closes the first two gaps as well, where the system lets Orchard make one.

**Mac.** Three traces lead to a program that detached itself. **The first two are sure, so Orchard ends it. The third one is not, because the program can be the owner's, so the run's log only names it.**

- It is in the session of a guard that still lives, or that this Host started. Once Host and guard are both gone, nothing holds the guard's number, and a later program can have had it. Then the log only names who is in that session.
- `TMPDIR` in its environment is the run's own folder. macOS hides the environment of its own programs, such as `sleep`.
- It began after the run started and works in the run's folders.

Known limit: a program that the agent started and that the owner then uses, such as a `tmux` server or an app through `open`, has the run's `TMPDIR` too and ends with the run.

A program without any of these traces is not found, so `detached` stays. **On a Mac the end of a run means: Orchard found nothing more of it.** The Accounts page says so. Only a virtual machine for each run would end that.

Nowhere does this undo what a tool started on another computer.

## 3. How a plugin is attached

**One Rust trait in the Host, and behind it a bridge to separate programs.** The types of the trait are the JSON of the contract.

- **The built-in runner implements the trait directly.** Its guard has to be the Host's own child, because it takes the end of the Host as its sign to stop everything.
- **Omnigent and T3 Code are separate programs,** attached the way [extensions](../../contracts/extension/README.md) are: a [manifest](../../contracts/runner/README.md#a-runner-as-a-program) that names a command, JSON lines, and no inherited environment. A new release of the product then needs a new plugin and no new Orchard, and a crash hits one run. They start agents and need the owner's sign-ins, so they get a kind of manifest and a consent of their own.

**Limits and stopping.** The trait blocks and knows no async runtime. Every call gets a `Limit`: a deadline, and a way for another thread to give the call up. The Host calls from a thread of its own.

- **The bridge starts one process for each call.** One that lives on would answer faster. But then a `stop` could wait behind a `look`, a crash would hit all runs, and a plugin could get used to a memory that is gone after a restart.
- When a call is over, for whatever reason, the bridge ends its process group. The built-in runner ends its own work or lets it keep the lock. Only the Host's own death leaves a call running. It then still owns the run's notes, so the next Host hears `unknown` and asks again.
- An answer counts only if the program then ends well. A crash after its line is no answer.
- **Each plugin has one folder for good,** for its sign-in and a list of what it made in its product. The bridge names it in `ORCHARD_PLUGIN_DATA`, and starts nothing if it is missing, a link or open to others. The Host makes it as `private/plugins/<id>` in Orchard's data folder. It has to be inside `private`, because that is what the sandboxes of workers and checks keep closed. The ID belongs to the plugin as the owner attached it, not to the name it gives itself. So another plugin with the same name never gets this sign-in. Removing a plugin removes the folder, after the owner's tap.
- A call can end with `NoAnswer`: time up, died, unreadable or a contradiction. That is a fault to show, and never an honest `unknown`. In the table of the contract both lead to the same careful step.

**Answers that overlap.** Because a `stop` gets past other calls, an answer can be older than what Orchard knows by then. The rules compare it with what was known when its request was sent. A `started` that arrives after `nothing` is fine if its `go` was sent before the `stop` was answered. After that it is a contradiction.

**Memory.** The Host forgets a run in the rules once it is settled, and never asks about it again. It ends the calls that are still under way. An answer that comes all the same is passed over, and the run does not come back. Until then no ID is forgotten, because it would be usable again. Instead there is an end to what one run may ask: a million characters.

**What would change my mind.** To the trait alone: both outside plugins end up written in Rust and released together with Orchard. To programs alone: the built-in runner has to run as another user or in a container. To a stream from the plugin: looking once a second is measurably too slow or too costly.

### A room that the Host holds

Omnigent's helpers can outlive its host program, so its plugin could never honestly say `nothing`. A guard in the plugin would be a second copy of the hardest part, and the bridge ends all that a call started. So the plugin [says what belongs in the room](../../contracts/runner/README.md#a-room-that-orchard-holds) through the optional call `room`, and the Host builds it and holds the guard. This widens what a plugin may ask for, so the list of what is refused came first. The Host can start and end such a room now. No owner can use that before a real plugin was tried: a variable opens it for the tests, and a released Orchard does not read it.

It is asked for each account and not for each run, because the owner confirms accounts. `describe` cannot carry it, since nothing new is required of a call that exists.

**The mark comes before the room.** A run without the mark of `go` is settled without any proof, because no agent can have started. In a room, something runs before `go` is sent. So the Host sets the same mark before it starts the room, and [the table above](#when-the-host-dies) stays true. With the mark, the store keeps the name that Linux gives to this start of the computer. A run without that name was never about to have a room, so nobody looks for one. From the mark on, both proofs below are needed, also if `go` was never sent.

**Two proofs, and both are needed.** The guard writes into the run's folder that it is about to start the room, and at the end that nothing of the room is left. The room has numbers of its own for its processes, so the system ends all of them with the first one. The plugin's `stop` is about the rest.

| The guard's record | `stop` | The place |
|---|---|---|
| Ended, from before the computer started, or the start never began | `nothing` | Free |
| Ended, from before the computer started, or the start never began | `something` or `unknown` | Taken, and the Host asks again. `detached` can be accepted by the owner, as for any plugin. |
| Not ended, torn or not readable | Whatever it says | Taken. The Host ends the room again. The owner's accepted risk does not help, because this is no doubt about the plugin. A restart of the computer does. |

**What the room leaves in its home folder is foreign.** The plugin works there with all the owner's rights, so a link could lead it to a private file, or make it write over one. The contract forbids to follow any. The Host cannot check that. The token has a folder of its own in the room, so whatever else the Host keeps about a run is not in there.

**A run gets one room at most.** The note about it is never replaced. An end that finds none leaves one, so that no late start comes after it.

**A restart of the computer always settles a room.** A place that nobody can free would be worse than a risk that the owner accepts. After a restart the computer has another name than the one in the store, and then the room has ended, whatever became of the notes. It was a file beside the notes at first. But then a program that tidies up could remove it, and a living room would have counted as ended. A time would not do, because clocks are set. If Linux does not tell the name, nothing counts as ended.

**The Host builds what the owner confirmed.** It asks the plugin for the room again before each start and compares, but takes nothing from the new answer. The room starts before `go`, so there is one more look for a stop in between: then `go` is never sent.

**One session has the tools.** In the trial with Omnigent a second session of the same person started Orchard's tools too, with the token of the run. So the Host gives them to the first session that calls one, until the room ends. A session is what the product names in `_meta.sessionId` of a call. Nothing of this is stored, because the room ends with the Host.

The first idea was one running `orchard mcp` for each session. A trial on 2026-12-24 with Omnigent 0.27.0 and Codex 0.180.0 showed that this takes the tools from an honest run:

| Case | `orchard mcp` | Session that Codex names |
|---|---|---|
| Several turns, a lost connection, a restarted server, a compaction | The same one | The same |
| A helper that Codex starts | **Another one, at the same time.** It made the first call | The same |
| A pause longer than Omnigent's limit, an hour by default | **Another one,** because Omnigent ends Codex and starts it again | The same |
| A second session on the same host | Another one | Another |

Two things had another sensible answer. The list of tools is free, because a product may ask for it without an agent, and a call is refused anyway. And calls without a name are all from one session, because the rule is against mix-ups and not against an attacker: whoever starts programs in the room can read the token. The weak side is that Codex does not document this field. A [test with the real Codex](../../crates/runner/tests/long_answers.rs) fails if it goes, where Codex is installed. It looks at the agent and a helper. That the name stays the same after a pause was only seen in the trial by hand. What Claude sends is not known yet.

**A yes from before does not count for a room.** One more optional call otherwise changes nothing for the owner, but `room` coming or going does. An older Orchard passes over the call that it does not know, so the plugin itself refuses a `go` without its room.

**Nothing to write, also no sign-in.** Omnigent links the owner's `auth.json` into the home folder of each session, so that a renewal by Codex reaches the owner's file. This was tried with Codex 0.180.0, made-up sign-ins and a server that takes each one once:

| The file is | Its sign-in ran out | What came of it |
|---|---|---|
| Reached through a link into its real folder | One Codex, or two at once | Works. A new file replaces the old one, and of two one reads what the other wrote. |
| Mounted by itself, to write | One Codex | It renews, cannot put the new file there, and fails. The owner's file keeps the old sign-in, which is used up. |
| Mounted by itself, to write | One in the room and the owner's own | The owner's own was faster and works. The one in the room fails. |
| Mounted by itself, only to read, server that renews in reach | One Codex | The same harm as above |
| Mounted by itself, only to read, that server out of reach | One Codex | It fails, and the owner's sign-in stays good |
| The same, and the sign-in still lasts | One Codex | Works, also if it was renewed 20 days ago |

To write safely, a room would need the owner's whole `.codex` folder. That holds their history and settings, and a changed setting would run outside later. So the file is there to read, and the server that renews is not among the servers.

The price: a run that outlasts the sign-in fails, and a plugin has to see to it before the start that enough time is left. How long OpenAI lets an old sign-in work after a newer one was given is not known here. An agent in the room can still read the file, also the part that renews, and the shared server can through it.

**One way out, in the Host.** The room gives its ports to the Host, and a proxy in the Host's process answers there. It ends with the Host, and no second process has to be guarded. The price is that the Host reads up to 8 KB of a question that an agent wrote. A socket in the room was tried first. A second sandbox with its own network still reached it, while it does not reach a port. The kind of address belongs to what the owner confirms, because a shared server can stand in a private network, and a name can be made to lead there. An address alone does not tell its kind, so the Host also asks the system which networks this computer is in. The proxy does not check the name inside TLS: that needs a parser for foreign data, and encrypted greetings get around it.

**A company's proxy is named when Orchard starts** ([issue 328](https://github.com/DrewRomanyk/Orchard/issues/328)). The account of a plugin has no settings of the owner's, and a plugin must not choose where everything goes. So the owner names it once for all rooms, with `--room-proxy`, and confirms it with each room. The way is the one of [an account that is paid by use](003-dispatch.md). What Orchard finds in the own network or on this computer it reaches directly, because a shared server at work often stands there, and a proxy elsewhere could not lead to this computer. One on this computer could, also to Orchard itself, so a server with the number of Orchard is refused then. Everything else goes through the proxy, also a name that nobody here knows. The price: Orchard looks up the names of a room, which it never does for a paid account behind a proxy. If the name service of the company is down for a moment, nobody can tell a near server from one behind the proxy. So one that was confirmed as near never counts as the other kind only because nobody finds it: nothing starts, and Orchard looks again by itself. The same holds for any name as long as nobody could look for it, because the owner would confirm the wrong way. If such a name is gone from the own network for good and only the proxy still knows it, the owner takes back their yes to the account and confirms it again with the new way. A name can come to lead to the proxy during a run, and a program that gets there has all of the proxy. So the Host compares the addresses at each direct connection with those of the proxy.

**What stays open:** whoever runs a confirmed server can steer the program in the room. The owner reads that before they confirm, below the names of the servers. A contract cannot say which path holds a sign-in, because a plugin could leave that out. So the Host names those of Codex, Claude and Gemini where it finds them, and says of all other places that a sign-in in them can be read too. A sign-in that Orchard finds there later is a change, and the owner is asked again.

**Nothing but printable ASCII in a room.** The owner agrees to what they read, so two rooms must not look the same. Some characters look like others, and some like nothing. A list of them always misses some, and spelled out as `\u{…}` one would look like an argument that really holds these signs. So Orchard refuses every argument and path with another character. The price: a folder with an umlaut in its name cannot be in a room, and the page says why.

**Orchard compares the paths, not what is in them.** So a program or a file in a confirmed place can become another one, and the yes still stands. To compare the content, Orchard would have to read whole folders before each start, and an agent's own history changes with each run. A socket in such a folder can be connected to, although the folder is only there to read. The plugin fills the home folder in the room, and nobody checks that. The owner reads all three before they confirm.

## 4. What each runner has today

**Exists** means tried or tested. **Documented** means only read. The built-in column is from the [code](../../crates/runner/README.md), the Omnigent one from the [trial](006-who-runs-agents.md#what-the-trial-showed) of 0.27.0 on a Mac. The T3 Code one is from its [trial](006-who-runs-agents.md#what-the-t3-code-trial-showed) of 0.1.17 on a Mac: **S** is a stand-in agent in a second copy, **A** is Antigravity in the owner's copy, **code** means only read in the program. Codex and Claude were not started there.

| | Built-in | Omnigent | T3 Code |
|---|---|---|---|
| Orchard's folder | Exists | Exists | Exists, S and A: the folder of a project. A clone or plain folder needs a project for each run, which the plugin makes and deletes. T3 writes checkpoint commits under `refs/t3` into its Git, against section 1. |
| Tools for this agent only | Exists | **Missing.** A second session used the same agent and its tool. | Missing in T3, S: a second thread of the project got them. **Exists with a launcher** that compares `T3CODE_THREAD_ID`, S and A. In Claude Code a tool server was seen to have the variable. Codex: not tried. |
| `prepare` | Exists: a waiting guard | **Missing for `codex-native`:** creating the session already starts Codex. So the plugin may only note it down, and creates it at `go`. | Exists, S and A: a thread without a message starts no process |
| One start for each run | The guard exists, the notes are missing | To build with notes. Whether a repeated message is noticed: not confirmed. | Exists, S: `clientRequestId`, also from a new process and after a restart of T3. The key belongs to the sign-in, and a new one started a second agent. So `prepare` makes the empty thread and notes it, and `go` sends into that thread. The thread then shows whether a run is there. |
| `look`, state | Exists | Exists, from the status and the open permissions together. A killed agent and a wrong model look the same. | Exists, S and A: running, completed, failed, `interrupted`, and `cancelled` after a restart. Waiting shows only in `pendingRequestCount` and the open item. A crash and an error differ only in their text. |
| `look`, lines | Exists while the Host lives. Keeping `sent` lines until they are confirmed is missing. | Exists in the stored history. The stream alone has gaps. | Exists, S: read by position, from new processes. The last item grows, so the plugin asks for it again. |
| `seesSent` | Partly, as its notes say for each tool | Not confirmed | Not tried. Commands and tool calls are in the thread, A. |
| Facts | The model that answered, if the tool names it. The rest is missing. | Exists for model, tokens and context | Model that answered: exists as `executedModel`, A, and empty for S and for Codex. There `model` names the one that was asked for. Tokens, context and limits: missing in the tools of MCP. |
| `hint` | Missing. Messages wait in `take_messages`. | A message steered a running answer. It is not bound to a turn, so `hint` is not offered until it can be. | A message steered a running turn, S. It is not bound to a turn and starts one if none runs, so not offered. |
| `decide` | Missing. What needs a permission is refused. | Exists, also for Codex's own with `codex-native`. A late answer gets the same reply as a good one, so the plugin has to look before and after. | Missing, S and A: the permission is shown, and only the app can decide it |
| `answer` | Missing. The agent uses `request_help`. | Exists for questions of `codex-native` that block, told apart from permissions. Others vanish with the turn. Claude Code: not tried. | Exists, S: told apart from permissions, once, also after eight hours. An answer outside the options was taken and reached the agent as cancelled, so the plugin checks it first. With a real product: not tried. |
| An ID for each profile | Partly: the tools say who pays, but not always who is signed in | To try, above all where a gateway sends the data | Partly, S: a provider has an ID in T3. Who is signed in and who pays: missing in what the tools say. |
| `nothing` after `stop` | Missing, see above | **Missing.** Late messages started work after a stop, and a command survived the deleted session. | **Missing on a Mac,** S and A: a detached command survived stop and archiving, and with S also a forced stop and deleting. The agent and its foreground command ended. Against a late start: exists by archiving. Linux: T3 uses a systemd scope for each agent where there is one, code, not tried. |
| Clean setup | Exists. Codex still reads the owner's `AGENTS.md`, and Antigravity rules and skills. | Partly. A home folder of its own kept the owner's setup out, the project's came in. | Missing: T3 adds its own instructions and tools to each agent, S. Whether the owner's setup can be left out: not tried. |
| Sandbox | Exists for Codex and Antigravity. Claude Code's was only read. | Not tried | Not tried. In `full-access` the agent's commands ran without asking, A. |
| Never starts again after `over` | Exists | Went on once after a restart of client or server. After one of the machine's service, the result was lost. | **Exists by archiving,** S. Before that it continued a running thread and one just started, as a second run, so its plugin says `goesOn` and archives before it says `over`. The same covers `autoResumeLimitedThreads`, code. The owner's settings stay as they are. |

Neither has shown enough for a real task. Omnigent [failed](006-who-runs-agents.md#what-the-second-trial-showed) at exclusive tools and a final stop. T3 Code did better: with a launcher the tools are exclusive, and an archived thread stays closed. A detached command and the sign-in for the whole computer remain.

## 5. Moving the built-in runner

Each step is one small change, and Orchard can stay at any of them. Two things keep that safe. The old columns are written until the last step, so an older record is never misread. And a step switches every place that asks one question at the same time, so two answers never exist side by side.

| Step | What has to be true | Tests that guard it |
|---|---|---|
| 1. Types, trait and [rules](../../scripts/runner_rules.py) in Rust, unused. **Done:** [`contract`](../../crates/runner/src/contract/mod.rs) | Rust reads every example and refuses all of the three `refused` files | `check-contracts.py` and [`runner_contract`](../../crates/runner/tests/runner_contract.rs) on the same files |
| 2. The built-in runner implements the trait, unused by the Host | A call ends when its limit is over, and a `stop` gets past a waiting `look`. One process owns a run's notes, which name the run and the installation and are on the disk before each effect. The cases pass with a bench that counts real processes and can end all of them itself. `sent` lines are kept until confirmed, also after a stop. New cases: an agent that hides gets `detached` and never `nothing`, the tools, the folder, links that lead out of a folder, a sandbox that fails to start, and links or hooks in the project that would break a clean setup. | [`process`](../../crates/runner/tests/process.rs), [`adapters`](../../crates/runner/tests/adapters.rs), [`programs`](../../crates/runner/tests/programs.rs) |
| 3. The store gets the run's identity, the runner's installation and "`go` was recorded" beside the process columns | The Host makes the folder for the notes itself, checks its real path and gives no other. Every question "had it a process" uses the new record in one change. Old rows count as started if they have a process, and as unknown if they are not settled. | [`answer-once`](../../journeys/answer-once.rs), above all `a_process_is_recorded_stopped_and_its_edits_kept_before_another_follows`, and [`survive-handoff`](../../journeys/survive-handoff.rs) |
| 4. Stop and repair go through `stop` | A run started the old way first gets notes made from its columns, but only if it has none yet, because newer ones know more. Shown for a Host that dies after that, after half a stop, and once more. A stop is proven only by an answer. Every error after "`go` was recorded" leaves the run to be cleared up, also a line nobody can read and a plugin that died while its agent goes on. `detached` is stored as such, and [question 1](#open) is answered. Edits are kept before anyone follows. | [`killed-host`](../../journeys/killed-host.rs) whole. In `process`: `a_reused_number_is_never_stopped`, `what_an_earlier_try_saw_is_stopped_although_the_group_is_gone` |
| 5. The Host follows with `look` and has the rule for the end | The same holds for errors here. It takes the moment before it sends a request, forgets a settled run, and shows a fault of the runner as one. A finish on its way wins against `over`, also a save that takes minutes. A runner that never says `last` holds nothing up for good. The last lines are confirmed before the folder goes. Limits and the owner's stop work during a flood of lines and while a look hangs. A failed write loses no line. | [`what-is-told`](../../journeys/what-is-told.rs), `a_refused_call_still_reached_orchard`, and in `killed-host` `owner_stops` and both seeds |
| 6. The Host starts with `prepare` and `go` | "`go` was recorded" is written only while the run is still active, before `go`. The trial of programs stays private to the built-in runner, in a copy that is thrown away. | In `killed-host`: `copied`, `guard_waits`, `process_recorded`, `agent_runs`. [`seven-steps`](../../journeys/seven-steps.rs) and [`worker-tools`](../../journeys/worker-tools.rs) |
| 7. Accounts come from `describe` | A new ID has no confirmation, and its budget goes on. The Host checks by itself who may start what, and trusts no answer for it. `unknown` never starts by itself, and a tap lifts no other limit. | The tests in [`accounts.rs`](../../crates/host/src/orchard/accounts.rs), [`contract`](../../crates/host/tests/contract.rs), and routing in `orchard-core` |
| 8. The old types and columns go | No row and no code needs them. The tests of behavior stay. | The full suite |

Step 6 comes after 4 and 5 on purpose: what can start a run the new way must already be able to follow and stop it. Then follows a trial of Omnigent.

### A plugin comes first

The owner wants T3 Code to run the agents soon. So the Lead moved a run through a plugin before steps 2 to 8. The built-in runner stays on its old way for now, and moves after the first real run through T3 Code.

| | One change | Waits for |
|---|---|---|
| a | The bridge, the manifest and its loader, with the fake as the first plugin. **Done.** | |
| b | The store has a table for runs of a plugin: identity, plugin, "`go` was recorded" and the last confirmed line. A run without a row is one of the built-in runner, so no old row changes. **Done.** | |
| c | The Host ends, stops and repairs such a run through the contract. Nobody accepts `detached` yet, so such a run keeps its place until f. **Done.** | |
| d | The Host loads plugins and offers their accounts, which the owner confirms. It makes each plugin's folder for good, and the owner can start its sign-in from the page. Nothing of a plugin runs before the owner [agreed to it](#what-the-owner-agrees-to). **Done,** but the page only shows the command of the sign-in. | a |
| e | The Host starts such a run and follows it. Like a built-in one it has no time limit, and the owner stops it. What the product waits for stands in the log, with the place to settle it. A whole run goes through [a plugin that starts the stand-in](../../journeys/run-through-a-plugin.rs). **Done.** | c, d |
| f | The owner accepts `detached` once for an account, with its date, and can [take it back](#settled-for-now). It frees the place only after the last lines are in. **Done.** | c |
| g | [The plugin for T3 Code](../../runners/t3-code/README.md). **Written,** tried with a stand-in agent only. | a |
| h | [The plugin for Omnigent](../../runners/omnigent/README.md), a trial on Linux with one Codex in a closed room. **Begun:** it starts, watches and ends a run with a made-up model. What the agent does stands only in Omnigent. | a, and the room |

#### What the owner agrees to

A plugin's program runs as the owner, without a sandbox. So a yes holds for exactly what they saw, and one function looks before each start whether that is still there:

- the real path of its folder, which must not be a link by now and not overlap with Orchard's data, where workers write,
- its name and version, the full path of its program, its arguments and the names of its variables,
- a digest of every file in the folder, with at most 1,000 files and 10 MB. What Git keeps in `.git` at the top and the `.DS_Store` that the Finder writes are left out, and a manifest that names one of them is refused.

If one of these is different, nothing runs, and the page says what changed. An update costs one tap. Another name in the same folder is another plugin with its own ID and private folder. So is the same name in another folder: if the plugin moved, or a newer one lies beside it, the page says that it is not the one from the old folder and that it has to be connected again. A run whose agent may still be working then waits for that tap, and goes on at once after it. The same holds for every other reason why Orchard cannot start the plugin, such as a missing program: the page shows it as something that needs the owner.

This does not cover somebody with the owner's rights who changes a file between the look and the start. It also does not cover what lies outside the folder, such as a new version of Node.

For an account Orchard keeps all that the plugin said about it. If something else is said later under the same ID, nothing starts with it until the owner confirms it again. What they accepted about the risk then ends too, and counts only for the runs that are there. If somebody else pays, its budget is gone. The versions of the product and its tool do not count, because they change often and mean nothing here. One more optional call, such as `models`, does not count either, but a missing one does. `room` counts both ways.

#### Taking a yes back

The owner can take back their yes to one account, or to a plugin with all of its accounts, for [issue 356](https://github.com/DrewRomanyk/Orchard/issues/356). It works also while the plugin is silent, broken or another one by now.

- **From the tap on nothing starts there.** The store decides that in the transaction of the start itself, so a start and a taking back at the same moment never both happen. The page names every worker on it, also one whose agent is not there yet, and the tap ends exactly those. If another one began since, the tap is refused. A thread's agent counts like every other.
- **The agents end first.** Right after the store's step the Host ends their runs and forgets the yes, and neither can fail. If a tap breaks off in between all the same, no new tap can end what is cut off already, so the same tap again ends everything that is cut off and still here. That holds for every tap that ends runs.
- **Orchard still calls the plugin to end them,** with `stop` and `look` and nothing else. Neither can start anything: only `go` does, and after a `stop` it is refused. Without this an agent would work on after the owner's no. It does so only while everything in the folder is what the owner had agreed to. Otherwise not even that runs, and the log tells the owner to stop the agent in the product.
- **A run is over when the plugin says so, and not before.** Until then it stays closed but not proven, and nothing takes its place, as after every other stop.
- **It counts as new.** The owner reads and confirms everything again, also the closed room, which is part of the yes to the account. The budget and the accepted risk end too, also a budget that was set while there was no yes. The risk still counts for the runs that are there. The account keeps its ID, because earlier runs name it.
- **A page from before changes nothing.** A tap names the time of the yes that it takes back, so it never ends a newer one. What the page sends with a yes is another mark after each taking back, so an old page cannot bring one back either.
- **The record stays:** what was allowed, since when, and who took it back at what time. Nothing in the plugin's folder or its own data is changed.

Without the plugin attached, its yes rests and cannot be taken back on the page. It counts again when the plugin comes back unchanged. The yes to one of its accounts can be taken back all the same.

#### When a start or a look goes wrong

- **`prepare` without an answer** is asked up to three times, because twice is fine. Then the run ends, and nothing was started.
- **`go` is asked once.** Without a clear answer Orchard looks whether the agent runs. A sign of it is that the plugin sees it work, or its first call to Orchard. After two minutes without any, the run ends and is closed through `stop`.
- **A stop that comes after `go` was recorded** can be there before the plugin hears of `go`. The agent then still starts. Orchard waits for the answer and stops it at once.
- **What a plugin said about an account** may be five seconds old at the tap. If somebody else is signed in or pays by then, only the plugin notices, and it has to refuse `go`. A case of the contract checks that.
- **A plugin that cannot see the agent** ends nothing. After three looks in a row the log says so, and what the agent hands in still counts. Every list then says since when Orchard cannot see it. After five minutes it needs the owner, as one thing for as long as it lasts, however often Orchard looks. The next good answer takes all of that away. A plugin that cannot be started at all already needs the owner, so its runs are not named a second time.
- **A plugin that changed under a running agent** waits for the owner's yes. Until then nobody sees or stops that agent, and the page says so.
- **When Orchard closes,** each run gets one `stop` of at most ten seconds. The next Host asks again until the answer is certain.

#### Two ways for a while

For a while there are two ways to follow a run. But each question has one place that answers it for both:

| Question | One answer |
|---|---|
| Was it let go? | A view in the store: its process is known, or its `go` was recorded. Everything that asks "had it a process" reads this. |
| Is it over? | Its first recorded ending |
| May another worker start? | The column `stopped`, as today. Only `nothing` sets it, or the risk that the owner accepted. That is recorded with the run, so the record never says `nothing`, and no Lead starts by itself after it. |
| How is it repaired? | The store says what it ran on, a process or a plugin. The Host has one fork for that. |

An account of a plugin never starts by itself at first, and counts as one with the owner's own logins, so each run is reviewed. Who pays decides which plan's rules hold. API keys and unknown payers are refused for now.

This costs something. The contract is first proven by a fake and by T3 Code, and not by Orchard's own processes. A plugin's permissions and questions are at first only shown, with a note to answer them in the product.

## Room for later

- **Another computer.** `place` says what kind it is, and only `local` exists. A new kind describes how the folder and the tools get there. Only a plugin that said it takes that kind may get it, so an old one never sees it. The notes already stay with Orchard.
- **More calls.** Interrupting, changing model or effort, and listing or stopping inner agents and commands become optional calls. An old plugin does not list them and stays valid. An answer may also get an optional field. Then a plugin that sends it needs an Orchard that knows it. Names that Orchard does not know stay plain words and are passed over.
- **Several turns.** The run, the product's `thread` and the present `turn` have names of their own. Today a run has one turn, and `over` ends it. Going on needs a new turn that the Host allowed first, and only then may this rule change.

## Settled for now

The project's Lead answered these after the review. The owner can change them.

1. **No run goes on while Orchard is away.** The Host stops what it finds. A product with `goesOn` may still do it until the Host is back.
2. **If a runner can never say `nothing`,** the owner may accept the risk with a recorded tap that shows the reason. The record says "accepted" and never `nothing`. No timer and no Lead may do this.
3. **A hint comes first.** An interruption follows when a real agent ignores one.
4. **Only this computer** in format 1.
5. **T3 Code gets a trial before a plugin.** Done, see [006](006-who-runs-agents.md#what-the-t3-code-trial-showed).
6. **The owner accepts `detached` once,** and not after each run. Drew decided this on 2026-12-23, with the wish to keep it simple. There is one acceptance for the built-in runner on this computer, and one for each account of a plugin, given when the owner confirms it as having full access. It is stored with its date, stands on the Accounts page and can be taken back, which holds from the next worker on.
   - It needs evidence that all known programs ended and that no start can follow. It never covers missing or torn notes, a search that failed, a known survivor or lost contact.
   - The run's token ends, its edits are kept, and what it sent out is still reviewed. The record says that the acceptance was used, and never `nothing`.
   - A Lead still starts by itself only after a confirmed stop, as [003](003-dispatch.md#a-question-may-start-the-project-lead) says.
   - `late` is far more serious, because the agent may not even have started yet. That stays one tap for one run.

## Open

1. **Can a product close a session for good?** Omnigent 0.27.0 cannot, so a lost start there stays `unknown` until the owner takes the risk. T3 Code 0.1.17 can: an archived thread takes no message. That says nothing about commands that detached themselves.
2. **Are 5 seconds for a call on its way and 30 for the last lines right?** They are guesses. Step 5 can measure them.
3. **Do questions of Claude Code come through Omnigent, and any through T3 Code,** and can a plugin tell them from permissions? For Codex through Omnigent the answer is yes. T3 Code does it for a stand-in, and Claude Code was not started there. Until it is tried, a plugin says `permission` or does not offer `answer`.

## What the reviews changed

The first version had thirteen cases, and a runner that started two agents and stopped one passed them all. The second had seventeen, and three more broken runners passed those. All four are now among the [broken ones](../../contracts/runner/fake/broken.py) that must be caught.

| Addition | What it guarantees |
|---|---|
| `run` and `files` in every call, no handle | A lost answer loses nothing. One start wins, whoever asks. |
| One owner of the notes, across processes | A call that was given up cannot undo what a newer one knows |
| An account ID for a fixed profile | A yes for one place never sends the data to another |
| `because` at an `unknown` stop | The owner sees which risk a tap accepts |
| `pays` and `reach` as demands | Nothing starts on another bill or with more reach than was confirmed |
| `turn` in `hint`, and turn and text in `decide` | No message answers a question, and a late yes allows nothing else |
| `answer`, and `options` and `free` in a question | What a product asks reaches the Lead or the owner instead of a window nobody looks at |
| `sent`, and `missing: sent` that stays | What left the computer is shown, or that it was lost |
| `last` | The Host knows when to begin the wait for a finish on its way |
| `calls` | Something new breaks no old plugin |
| `room`, for each account | The guard has one owner, and the owner sees all that is in the room |
| The mark of `go` before the room starts | Nobody takes the place while something in a room still runs |
| [Rules](../../scripts/runner_rules.py) beside the schemas | Lines that contradict each other are refused |
| A bench that counts effects, and deaths around each one | A runner cannot pass with the right words |
| A `look` that holds nothing while it waits | A stop does not wait for news |
| Rules that know when a request was sent | An honest late answer is not taken for a fault |
| Strict [lines](../../contracts/runner/refused-lines.json) | Two languages never read one line in two ways |

Removed: the handle, free text to an agent, `queued`, and a refusal for each optional call.
