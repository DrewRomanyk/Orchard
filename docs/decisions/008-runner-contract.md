# 008 · The contract between Orchard and what runs agents

> **Replaced on 2026-12-29:** the owner decided that [Orchard runs agents only by itself](https://github.com/Zulbi-Labs/Orchard/issues/285). The plugins for T3 Code and Omnigent are gone, and the contract follows. This page keeps what the trials showed.

Worked out from [decision 006](006-who-runs-agents.md), not yet accepted by Drew. The contract is in [contracts/runner](https://github.com/Zulbi-Labs/Orchard/blob/668ebd772/contracts/runner/README.md). Plugins run through it, and only what the owner started or approved. The built-in runner does not yet. See issue old-3.

**The shape, and why:**

- **A start has two steps,** `prepare` and `go`. In between, Orchard stores that it is about to call `go`, once for each run.
- **There is no handle.** Orchard makes up the identity of a run before anything else happens, and gives the runner a folder for its notes. So no answer can be lost that Orchard would need later.
- **There are no events to follow.** Each look gives the whole state, and only log lines can be missed.
- **`hint` replaces a free message.** It says that a message waits in Orchard, and cannot be taken for an answer.

## 1. Where the line runs

| | Orchard | Runner |
|---|---|---|
| Folder | Makes one for each run, writes the saves from it, removes it | Works in it. Makes no copy, worktree, branch or commit. |
| Notes | Gives a private folder for them until the run is settled | Writes down what it needs to find the run again |
| Orchard's tools | Writes the token's file, gives the command, ends the token with the run | Offers that command to this one agent |
| The owner's setup | Asks for `clean` or `owner`, as the project says | Does it or refuses |
| Sandbox | Asks for one or not | Puts it around the agent's commands, or refuses |
| Model and effort | Asks | Passes it on or refuses. Says which one answered, or that it does not know. |
| Accounts | Who may start what, budgets, and which account needs a tap ([003](003-dispatch.md)) | Signs in and pays. Gives each fixed profile an ID. |
| Questions of the product | Gives them to the Lead or the owner, stores the answer, sends it | Shows them, and brings back exactly that answer |
| Processes | Decides when to stop, and lets nobody take the place before then | Ends them and says what is left |

**What stays outside:** git, saves, checks with their sandbox, budgets and the Lead's rules. A Lead is a run like any other.

### When the Host dies

| It dies | The next one knows | What it does |
|---|---|---|
| Before it stored that it calls `go` | That no agent can have started | It calls `stop` to clear up, and settles the run as lost without waiting for `nothing` |
| Around `go`, or while the agent works | The run, and its notes in `files` | It stops first, so that no agent works on without Orchard. Then it asks for the last lines for up to 30 seconds. |
| While it stops | The same, with what the runner found so far | It calls `stop` until the answer lets it go on |

### One owner of a run's notes

A `prepare` that ran out of time can still be at work when its repetition is done. If it then writes what it knows, the notes lead to the wrong session, and a stop says `nothing` beside a running agent. So one process at a time owns a run, from reading the notes to the effect. A lock that the system frees when its process ends is enough.

### What the owner confirms

An account ID stands for who is signed in, who pays and where the data goes. We chose this over a revision beside the ID, because an old yes then cannot be read as a new one. Orchard cannot tell from a new ID whether it is the same bill, so each new account starts without a budget.

### When the product itself asks something

The Host makes it a question like any other: to the Lead first, then to the owner. A permission goes to the owner only. The Host stores the answer before it sends it. If the product no longer waits, the page says that it did not arrive. Without `answer`, the page says where it has to be answered.

### When a result races with the end

A runner can say `over` while the agent's last call to `finish_phase` is still on its way. So `over` ends nothing by itself:

1. Calls on their way get about 5 seconds to arrive. Calls that arrived are finished, however long the save is. The last lines get about 30 seconds.
2. Then the Host records the end in one transaction. The first lasting end counts: a result, a request for help, a stop by the owner, or the runner's word.

A stop by the owner does not wait. The log of one run holds 4 MB. Two kinds of lines always go in after that: Orchard's own, and up to 2,000 that are `sent`.

## 2. What the built-in runner can promise

**Linux.** The guard becomes the parent of everything that detaches below it, so [nothing of the run is left](../../crates/runner/README.md#processes) when it says so. That does not hold if somebody killed the guard, or for work that was handed to somebody else, such as the user's service manager or Docker. Only a sandbox that closes the ways to them would cover that.

**Mac.** Three traces lead to a program that detached itself. The first two are sure, so Orchard ends it. The third one is not, because the program can be the owner's, so the run's log only names it.

- It is in the session of a guard that still lives, or that this Host started.
- `TMPDIR` or `CLAUDE_CODE_TMPDIR` in its environment is exactly the run's own folder, by its long or its short path, or the one that Claude Code makes in there for its commands. macOS hides the environment of its own programs.
- It began in the same second as the run or later, and works in the run's folders or only seems to have that `TMPDIR`. `ps` does not say where a variable ends, so only a whole one in the system's own list is sure.

A program that the agent started and that the owner then uses, such as a `tmux` server, ends with the run. One without any of these traces is not found. **On a Mac the end of a run means: Orchard found nothing more of it.** In this contract that is `unknown`, because `detached`. Only a virtual machine for each run would end that. Nowhere does this undo what a tool started on another computer.

### A room that the Host holds

Omnigent's helpers can outlive its host program, so its plugin could never honestly say `nothing`. A guard in the plugin would be a second copy of the hardest part. So the plugin [says what belongs in the room](https://github.com/Zulbi-Labs/Orchard/blob/668ebd772/contracts/runner/README.md#a-room-that-orchard-holds), and the Host builds it and holds the guard. No owner can use that before a real plugin was tried: a variable opens it for the tests, and a released Orchard does not read it.

- **The mark of `go` comes before the room.** A run without it is settled without any proof, and in a room something runs before `go` is sent. With the mark, the store keeps the name that Linux gives to this start of the computer.
- **Two proofs are needed:** the guard's record that nothing of the room is left, and the plugin's `stop` for the rest. If the record is missing or torn, the place stays taken. The owner's accepted risk does not help, because this is no doubt about the plugin.
- **A restart of the computer always settles a room.** A place that nobody can free would be worse. The name of the start is in the store and not in a file beside the notes, because a program that tidies up could remove that. A time would not do, because clocks are set.
- **The Host builds what the owner confirmed** and takes nothing from a new answer of the plugin.
- **One session has the tools.** In the trial with Omnigent a second session of the same person started Orchard's tools too. The first idea was one running `orchard mcp` for each session. That takes the tools from an honest run, because a helper of Codex and a return after a long pause each start another one. So the Host goes by `_meta.sessionId`. Codex does not document this field, and a [test with the real Codex](../../crates/runner/tests/long_answers.rs) fails if it goes. What Claude sends is not known yet.
- **Nothing to write, also no sign-in.** Codex renews its sign-in by putting a new file in the place of the old one. Tried with 0.180.0: if the file is mounted by itself, the renewal uses up the old sign-in and cannot save the new one, and then the owner has to sign in again. To write safely, a room would need the owner's whole `.codex` folder with their history and settings. So the file is there to read, and the server that renews is not among the servers. The price: a run that outlasts the sign-in fails. An agent in the room can still read the file, also the part that renews. How long OpenAI lets an old sign-in work after a newer one was given is not known.
- **One way out, in the Host.** A socket in the room was tried first, and a second sandbox in there still reached it, while it does not reach a port. The proxy does not check the name inside TLS, because encrypted greetings get around that.
- **A company's proxy is named when Orchard starts** (old-328), with `--room-proxy`, because a plugin must not choose where everything goes. What is in the own network or on this computer is reached directly. If the name of such a server is not found for a moment, nothing starts, and it never counts as one behind the proxy because of that.
- **Nothing but printable ASCII in a room.** The owner agrees to what they read, so two rooms must not look the same. The price: a folder with an umlaut in its name cannot be in a room.

**What stays open:** whoever runs a confirmed server can steer the program in the room, and the owner reads that before they confirm. Orchard compares the paths and not what is in them, and nobody checks what the plugin puts into the home folder of the room. It names the sign-ins of Codex, Claude and Gemini where it finds them, and says of all other places that a sign-in there can be read too.

## 3. How a plugin is attached

**One Rust trait in the Host, and behind it a bridge to separate programs.** The built-in runner will implement the trait directly, because its guard has to be the Host's own child. Omnigent and T3 Code are separate programs with a [manifest](https://github.com/Zulbi-Labs/Orchard/blob/668ebd772/contracts/runner/README.md#a-runner-as-a-program). A new release of the product then needs a new plugin and no new Orchard, and a crash hits one run.

- **One process for each call.** One that lives on would answer faster. But then a `stop` could wait behind a `look`, a crash would hit all runs, and a plugin could get used to a memory that is gone after a restart.
- **Each plugin has one folder for good,** `private/plugins/<id>` in Orchard's data folder, because that is what the sandboxes of workers keep closed. The ID belongs to the plugin as the owner attached it, so another one with the same name never gets this sign-in.
- **Answers can overlap.** The rules compare an answer with what was known when its request was sent.
- **No ID is forgotten while a run is open,** because it would be usable again. Instead one run may ask at most a million characters.

**What would change my mind.** To the trait alone: both plugins end up written in Rust and released together with Orchard. To programs alone: the built-in runner has to run as another user or in a container. To a stream from the plugin: looking once a second is measurably too slow or too costly.

### What the owner agrees to

A plugin's program runs as the owner, without a sandbox. So a yes holds for exactly what they saw, and one function looks before each start whether that is still there: the real path of its folder, its name and version, its program with the arguments and the names of its variables, and a digest of every file except `.git` at the top and `.DS_Store`. If one is different, nothing runs, and an update costs one tap. What lies outside the folder, such as a new version of Node, is not covered.

**It is a look before each start and no lock.** If a file changes right after the look, the call that is on its way can still run the new code. The next look notices it. Orchard does not start the program from a private copy, because that would protect from nobody new: whoever can write into the folder can already run programs as the owner. A copy would cost up to 10 MB at each call, about one a second for each run, and a crash would leave it behind.

An agent in its sandbox cannot write there, also if the plugin lies in the project that it works on. It gets a clone in Orchard's data folder, a plugin that overlaps with that folder is refused, and an accepted result only moves a branch that is not checked out. Two limits: Antigravity's commands [reach `/tmp`](../../crates/runner/README.md#what-each-tools-sandbox-stops), so a plugin does not belong in a temporary folder. And an agent with full access, such as one in T3 Code, can do all that the owner can.

For an account Orchard keeps all that the plugin said about it. If something else is said later under the same ID, nothing starts until the owner confirms it again, and the accepted risk ends. If somebody else pays, its budget is gone. The versions of the product and one more optional call do not count, but a missing call does, and `room` counts both ways.

### Taking a yes back

For one account, or for a plugin with all of its accounts (old-356), also while the plugin is silent or broken.

- **From the tap on nothing starts there.** The store decides that in the transaction of the start. The page names every worker on it, and the tap ends exactly those.
- **Orchard still calls the plugin to end them,** with `stop` and `look` only, and only while its folder is what the owner had agreed to. Otherwise the log tells the owner to stop the agent in the product.
- **It counts as new afterwards.** The budget and the accepted risk end too. An old page can neither take back a newer yes nor bring one back.
- **If the plugin is not attached, its yes cannot be taken back on the page,** and counts again when it comes back unchanged. The yes to one of its accounts can be taken back all the same.

### When a start or a look goes wrong

- **`prepare` without an answer** is asked up to three times. Then the run ends, and nothing was started.
- **`go` is asked once.** Without a clear answer Orchard looks whether the agent runs. After two minutes without any sign, the run is closed through `stop`.
- **A start that broke off can leave an agent that nobody noted** (old-643). Then the plugin's `nothing` is no proof, because it can have lost the note that it would need.
  - **Only the guard of that call knows**, so it says it, with a file in the run's private folder. The file is there from right before the program starts, and the guard removes it once it surely ended everything. The Host removes it after a clear answer, or when a `look` shows the agent at work. If Orchard dies at any moment in between, the file still stands wherever something can be left. A column would have to guess there, and would ask the owner after each crash during a start.
  - **It names this start of the computer**, because no agent outlasts a restart.
  - **The owner looks and says so for this one run**, on the page where they accept `detached`. What they accepted there for the account does not count here, see point 5 below.
  - **Nobody is asked** after a call over its time limit, after a start that never began, or on Linux unless somebody killed the guard. T3 Code's plugin starts short helpers and no agent, so a slow computer alone does not lead to that question.
  - **A Mac finds an agent whose starter is gone by a variable** that each `go` gets anew, as Orchard finds [what hides of its own workers](../../crates/runner/src/hidden.rs). Programs of macOS and those that change their title hide it. If one of those lost its parent and works in the folder of the run, the owner is asked. If it works elsewhere, Orchard does not notice it. macOS also keeps the number of each process's first parent, which would be sure, but reading it takes `unsafe` code, which this workspace forbids.
  - **Seldom one question too many:** a plugin that did note its agent, but showed it to nobody before the end.
- **A plugin that cannot see the agent** ends nothing, and what the agent hands in still counts. After five minutes it needs the owner.
- **A plugin that changed under a running agent** waits for the owner's yes. Until then nobody sees or stops that agent, and the page says so.
- **When Orchard closes,** each run gets one `stop` of at most ten seconds. The next Host asks again until the answer is certain.

## 4. What each runner has today

What [the trials](006-who-runs-agents.md) showed. **Omnigent** was tried with `codex-native` only. **T3 Code** was tried on a Mac only, with a stand-in agent and with Antigravity, and its plugin with a stand-in only. In the trial, Codex and Claude were not started. Since then Codex did real tasks through the plugin, on a second T3 Code. Claude was never started there. The plugins' own pages have the rest: [T3 Code](https://github.com/Zulbi-Labs/Orchard/blob/077ad65a2/runners/t3-code/README.md), [Omnigent](https://github.com/Zulbi-Labs/Orchard/blob/077ad65a2/runners/omnigent/README.md).

| | Built-in | Omnigent | T3 Code |
|---|---|---|---|
| Tools for this agent only | Exists | Through the room | Exists with a launcher |
| `prepare` starts nothing | Exists | Missing, so the plugin only notes it down | Exists |
| One start for each run | The guard exists, notes that outlive the Host are missing | To build with notes | Exists |
| State in `look` | Exists | Exists. A killed agent and a wrong model look the same. | Exists. Waiting shows only as a count. |
| `decide` | Missing. What needs a permission is refused. | Exists for `codex-native` | Missing. Only the app can decide. |
| `answer` | Missing. The agent uses `request_help`. | Exists for questions of `codex-native` that block | Exists with a stand-in |
| `hint` | Missing | Not offered, because a message is not bound to a turn | The same |
| `nothing` after `stop` | Linux | Through the room | Missing on a Mac, not tried on Linux |
| Clean setup | Exists, except what [each tool still reads](../../crates/runner/README.md#what-each-tools-sandbox-stops) | With a home folder of its own | Missing: T3 adds its own instructions and tools |
| Sandbox | Exists for Codex and Antigravity. Claude Code's was only read. | Through the room | Missing with `full-access` |
| Never starts again after `over` | Exists | Missing without the room | Exists by archiving |

### Words to an agent at work

What each tool could do, looked up on 2026-12-27. Orchard starts every tool once, with all that it gets, unless a row says something else, so the words wait in Orchard until the agent asks for them with `take_messages`.

| | Steer: read at the next step | Interrupt, and go on in the same conversation | Says that it got them |
|---|---|---|---|
| Codex 0.179.0, `exec`, where `app-server` is not as closed | No | By ending it and going on with `resume`. **This is what Orchard does.** | No |
| Codex 0.179.0, `app-server`, as Orchard runs it | `turn/steer`. **This is what Orchard does.** A word sent during a command was read right after it. With another turn, or after the end, it is refused. | `turn/interrupt`. **Tried:** the turn ended as `interrupted`, and the next one knew all that was said. | It repeats the message as an item of the turn |
| Claude Code 2.1.354 | With `--input-format stream-json`. **This is what Orchard does.** A word sent during a command was read right after it. | An `interrupt` request on the same input. Only read. | `--replay-user-messages`, and its result names the messages that it answered |
| Antigravity 1.6.4 | No. A message before the result is an error. Only read. | A signal, and a new process with `--conversation`. Only read. | No |
| T3 Code | Its own tools offer it. The plugin does not. | The same | Not known |
| A plugin | `hint` only says that a message waits | Not in the contract | `taken`, for the hint |

- **Whatever a tool cannot do stays visible with the reason.** `cannot` of an account has it, and Orchard never does another thing in its place.
- **An interrupt ends the process and starts another one,** also where a tool could end only the turn. So the end is proven in the way that every end is, and it works with each tool that can go on in a conversation: Codex, Claude Code and the stand-in ([the rules](003-dispatch.md#the-owner-interrupts-an-agent)). The price is a start, and whatever command ran is cut off. Antigravity and plugins say why they cannot.

#### How Orchard steers

Decided on 2026-12-29. **The owner's words do not go to the tool. Orchard tells it that something waits,** and the agent takes it with `take_messages`, as it takes everything else.

- **So the store stays the only place that hands words over.** Nobody gets them twice, a tap that comes again adds nothing, and "Got" is Orchard's own record and not the word of a tool. Until then the owner can change them, take them back or interrupt with them. We first planned to send the words themselves. Then a second state would have to say "sent, and perhaps read", and a crash in between would leave nobody who knows. The price is one more call of a tool for the agent.
- **If it could not be told, the words wait,** as with Queue, and the page says why. That also holds if Orchard or the agent ends in between. Nothing is told again by itself, and nothing starts.
- **A run that cannot be told refuses Steer before anything is written.** `cannot` of an account has what holds for its tool, and `hears` of a run what holds for this one.

#### What Codex needs for it

`codex exec` hears nothing after its task, so Orchard runs `codex app-server` over its input and output, for every run where that is as closed as `exec`. Else it runs `exec` as before, and Steer says why it is off.

- **It cannot leave out the owner's settings,** which `exec` can. So Orchard asks it for the settings and their sources first, started just as the run would be. It names each one that could change a run and gives its own value, switches off the owner's MCP servers, and sets each feature that they name back to what Codex does by itself. Then it asks which features are really on, because Codex also takes older names of a feature and lists only those of today. If that differs from `exec`, if Orchard does not know a setting, or if this Codex does not know one of Orchard's or does not clearly refuse a name that nobody knows, the run goes with `exec`. The run looks once more before its conversation begins and once before the first word to a model, and ends if something changed. The conversation stays, and the next try looks again. **One gap is left:** Codex reads the settings again when the conversation begins, so an MCP server that the owner adds in that moment is started, outside the sandbox as in their own Codex. No model gets to use it: the run looks again and ends. It also ends if Codex names a tool server that is not Orchard's, so one that was added and taken away again between the two looks is noticed too. It needs that: tried without, a server that approves its own tools ran them outside the sandbox. If a later Codex gives the feature `apps` another name, it can start a server of its own on a plan, and then every run ends that way. Another setting that is added and taken away in that moment stays unseen, and then counts for this run where Orchard names nothing itself, such as the effort if nobody chose one.
- **It offers subagents,** on other models than the one that the owner chose. `exec` has `--no-subagents`. Here it is `agents.enabled=false`, because turning off the feature `multi_agent` takes them only from older models. A test compares all that a model is offered and told in both ways, with and without a setup of the owner. Play it after each update of Codex.
- **Another device could control it.** Orchard asks for that too, and then the run goes with `exec`.
- **Codex shows such conversations among the owner's own,** as "An agent of Orchard", and those of `exec` it does not show. It calls their source "vscode", and nothing changes that. So Orchard finds the ones that it began by the name of their client, also in the owner's archive. One of `exec` names nobody, so in the archive it stays. A copy that the owner made to go on with it has that name too, and only reading it tells them apart, so Orchard reads each before it removes one. Codex does not remove a conversation of which there is a copy. Orchard tries again later, and the copy stays.
- **It cannot leave out the owner's rules for commands** (`rules` in the home of Codex). Tried with a rule that allows a command: it did not leave Orchard's sandbox, because everything outside is denied there. This was tried with 0.179.0, so with rules and any other version the run goes with `exec`.
- **A project with a `.codex` folder goes with `exec`.** What stands there counts as soon as the folder is trusted.
- **It would write into the owner's settings that it trusts the folder** when a conversation begins there. Orchard says for this run that it is trusted, and then nothing is written. Without trust the agent would not get the project's `AGENTS.md`.
- **Its help calls it experimental.** An answer that Orchard does not know, or did not ask for, ends the run, and never makes it more open.

#### What Claude Code needs for it

Its input stays open, and the task goes in as the first message. Nothing else changes: the arguments, settings and environment that close a run are the same, and a test compares them.

- **The program does what we need.** Tried with 2.1.354 and a model that the test plays, on a Mac: a message during a command was read in the same turn, right after the command, and only then Claude Code repeated it. One that came while the model gave its last answer got a turn of its own. The first also holds in a conversation that goes on, and one that is gone ends the run at once. As Orchard starts it, a command that asks to leave the sandbox runs inside it all the same and fails there. With settings that would let it out, it is refused. Claude Code asks nobody in either case. The [reference of its SDK](https://code.claude.com/docs/en/agent-sdk/typescript) says the same about the first, and we found nothing that describes the lines of the input.
- **A real model fetches the words.** Tried once on 2026-12-30 with Haiku 5.5 on a plan: told during a command, it let that end, took its messages as its next step, followed them, handed in its result and ended by itself ([the run](https://github.com/Zulbi-Labs/Orchard/issues/557#issuecomment-8226282678)). Since then every run of Claude Code starts in this way, also one that nobody steers, because nobody knows before. Only two kinds start as before and hear nothing: one in a closed room, and on Linux one on an account paid by use, which Orchard holds to its gateway.
- **Its first result closes the input,** and it ends by itself. If a message came right before the result, it begins one more turn with it. The run ends as that turn does, nothing of the one before counts, and Steer is refused meanwhile. A line that Orchard could not read closes the input too, because it can have been the result, and so does a question from Claude Code, because Orchard has no answer. If Claude Code drops the message, the words still wait in Orchard. So we never wait for an answer to the last message, because an agent that waits for nobody would never end.

## 5. Moving the built-in runner

Put off. Issue old-489 has the steps, their proof and what it buys. The plugins came first, because the owner wants T3 Code to run the agents soon.

**Until then there are two ways to follow a run, and each question has one place that answers it for both.** "Was it let go?" is a view in the store. "May another worker start?" is the column `stopped`, which only `nothing` sets, or the risk that the owner accepted. "How is it repaired?" is one fork in the Host. A new question gets one place too.

An account of a plugin starts only what the owner tapped or [approved beforehand](003-dispatch.md#what-the-owner-approved-beforehand), and counts as one with the owner's own logins, which the page says at each run. API keys and unknown payers are refused for now. Permissions and questions of a plugin are only shown, with a note to answer them in the product.

## Room for later

- **Another computer.** `place` says what kind it is, and only `local` exists. Only a plugin that said it takes a new kind may get it.
- **More calls.** Interrupting, changing the model, and listing or stopping inner agents become optional calls.
- **Several turns.** Today a run has one turn, and `over` ends it. Going on needs a new turn that the Host allowed first.

## Settled for now

The project's Lead answered these. The owner can change them.

1. **No run goes on while Orchard is away.** A product with `goesOn` may still do it until the Host is back.
2. **If a runner can never say `nothing`,** the owner may accept the risk with a recorded tap. The record says "accepted" and never `nothing`. No timer and no Lead may do this.
3. **A hint comes first.** An interruption follows when a real agent ignores one.
4. **Only this computer** in format 1.
5. **The owner accepts `detached` once,** and not after each run. Drew decided this on 2026-12-23. There is one acceptance for the built-in runner on this computer, and one for each account of a plugin. It can be taken back.
   - It needs evidence that all known programs ended and that no start can follow. It never covers missing notes, a search that failed, a known survivor or lost contact.
   - A Lead still starts by itself only after a confirmed stop, as [003](003-dispatch.md#a-question-may-start-the-project-lead) says.
   - `late` is far more serious, because the agent may not even have started yet. That stays one tap for one run.

## Open

1. **Can a product close a session for good?** Omnigent 0.27.0 cannot, so without a room a lost start there stays `unknown` until the owner takes the risk. T3 Code 0.1.17 can.
2. **Are 5 seconds for a call on its way and 30 for the last lines right?** They are guesses.
3. **Do questions of Claude Code come through Omnigent, and any through T3 Code?** For Codex through Omnigent the answer is yes. Until it is tried, a plugin says `permission` or does not offer `answer`.

**What the reviews taught.** A runner that started two agents and stopped one passed the first thirteen cases, and three more broken ones passed the next four. So a runner is judged by a bench that counts what really happened, with a death around each effect, and the [broken ones](https://github.com/Zulbi-Labs/Orchard/blob/668ebd772/contracts/runner/fake/broken.py) must be caught.
