# 008 · Starting and stopping an agent

**The earlier contract was replaced on 2026-12-29.** [Decision 006](006-who-runs-agents.md) explains why Orchard now runs agents itself. One Host records what it allowed, gives the run its tools and accounts for its end. A lost connection alone cannot tell the Host whether an agent stopped.

The [rules for starting work](003-dispatch.md) apply even when the same agent continues. The Host records the guard before it lets the tool start. A result and the end of the process are separate events. Nothing takes a run's place while its end is uncertain.

The tool supplies the sandbox for its commands. Orchard has its own [sandbox for checks](../../crates/runner/README.md#checks). On Linux it also [limits the network of a tool paid by use](../../crates/runner/README.md#only-the-gateway). The tool keeps the same access to files and processes.

## What the built-in runner can promise

**Linux.** The guard becomes the parent of everything that detaches below it, so [nothing of the run is left](../../crates/runner/README.md#processes) when it says so. That does not hold if somebody killed the guard, or for work that was handed to somebody else, such as the user's service manager or Docker. Only a sandbox that closes the ways to them would cover that.

**Mac.** Three traces lead to a program that detached itself. The first two are sure, so Orchard ends it. The third one is not, because the program can be the owner's, so the run's log only names it.

- It is in the session of a guard that still lives, or that this Host started.
- `TMPDIR` or `CLAUDE_CODE_TMPDIR` in its environment is exactly the run's own folder, by its long or its short path, or the one that Claude Code makes in there for its commands. macOS hides the environment of its own programs.
- It began in the same second as the run or later, and works in the run's folders or only seems to have that `TMPDIR`. `ps` does not say where a variable ends, so only a whole one in the system's own list is sure.

A program that the agent started and that the owner then uses, such as a `tmux` server, ends with the run. One without any of these traces is not found. **On a Mac the end of a run means: Orchard found nothing more of it.** Nothing here undoes what a tool started on another computer.

## Words to an agent at work

What each tool could do, looked up on 2026-12-27. Orchard starts every tool once, with all that it gets, unless a row says something else, so the words wait in Orchard until the agent asks for them with `take_messages`.

| | Steer: read at the next step | Interrupt, and go on in the same conversation | Says that it got them |
|---|---|---|---|
| Codex 0.179.0, `exec`, where `app-server` is not as closed | No | By ending it and going on with `resume`. **This is what Orchard does.** | No |
| Codex 0.179.0, `app-server`, as Orchard runs it | `turn/steer`. **This is what Orchard does.** A word sent during a command was read right after it. With another turn, or after the end, it is refused. | `turn/interrupt`. **Tried:** the turn ended as `interrupted`, and the next one knew all that was said. | It repeats the message as an item of the turn |
| Claude Code 2.1.354 | With `--input-format stream-json`. **This is what Orchard does.** A word sent during a command was read right after it. | An `interrupt` request on the same input. Only read. | `--replay-user-messages`, and its result names the messages that it answered |
| Antigravity 1.6.4 | No. A message before the result is an error. Only read. | A signal, and a new process with `--conversation`. Only read. | No |

- **Whatever a tool cannot do stays visible with the reason.** `cannot` of an account has it, and Orchard never does another thing in its place.
- **An interrupt ends the process and starts another one,** also where a tool could end only the turn. So the end is proven in the way that every end is, and it works with each tool that can go on in a conversation: Codex, Claude Code and the stand-in ([the rules](003-dispatch.md#the-owner-interrupts-an-agent)). The price is a start, and whatever command ran is cut off. Antigravity says why it cannot interrupt.

### How Orchard steers

Decided on 2026-12-29. **The owner's words do not go to the tool. Orchard tells it that something waits,** and the agent takes it with `take_messages`, as it takes everything else.

- **So the store stays the only place that hands words over.** Nobody gets them twice, a tap that comes again adds nothing, and "Got" is Orchard's own record and not the word of a tool. Until then the owner can change them, take them back or interrupt with them. We first planned to send the words themselves. Then a second state would have to say "sent, and perhaps read", and a crash in between would leave nobody who knows. The price is one more call of a tool for the agent.
- **If it could not be told, the words wait,** as with Queue, and the page says why. That also holds if Orchard or the agent ends in between. Nothing is told again by itself, and nothing starts.
- **A run that cannot be told refuses Steer before anything is written.** `cannot` of an account has what holds for its tool, and `hears` of a run what holds for this one.

### What Codex needs for it

`codex exec` hears nothing after its task, so Orchard runs `codex app-server` over its input and output, for every run where that is as closed as `exec`. Else it runs `exec` as before, and Steer says why it is off.

- **It cannot leave out the owner's settings,** which `exec` can. So Orchard asks it for the settings and their sources first, started just as the run would be. It names each one that could change a run and gives its own value, switches off the owner's MCP servers, and sets each feature that they name back to what Codex does by itself. Then it asks which features are really on, because Codex also takes older names of a feature and lists only those of today. If that differs from `exec`, if Orchard does not know a setting, or if this Codex does not know one of Orchard's or does not clearly refuse a name that nobody knows, the run goes with `exec`. The run looks once more before its conversation begins and once before the first word to a model, and ends if something changed. The conversation stays, and the next try looks again. **One gap is left:** Codex reads the settings again when the conversation begins, so an MCP server that the owner adds in that moment is started, outside the sandbox as in their own Codex. No model gets to use it: the run looks again and ends. It also ends if Codex names a tool server that is not Orchard's, so one that was added and taken away again between the two looks is noticed too. It needs that: tried without, a server that approves its own tools ran them outside the sandbox. If a later Codex gives the feature `apps` another name, it can start a server of its own on a plan, and then every run ends that way. Another setting that is added and taken away in that moment stays unseen, and then counts for this run where Orchard names nothing itself, such as the effort if nobody chose one.
- **It offers subagents,** on other models than the one that the owner chose. `exec` has `--no-subagents`. Here it is `agents.enabled=false`, because turning off the feature `multi_agent` takes them only from older models. A test compares all that a model is offered and told in both ways, with and without a setup of the owner. Play it after each update of Codex.
- **Another device could control it.** Orchard asks for that too, and then the run goes with `exec`.
- **Codex shows such conversations among the owner's own,** as "An agent of Orchard", and those of `exec` it does not show. It calls their source "vscode", and nothing changes that. So Orchard finds the ones that it began by the name of their client, also in the owner's archive. One of `exec` names nobody, so in the archive it stays. A copy that the owner made to go on with it has that name too, and only reading it tells them apart, so Orchard reads each before it removes one. Codex does not remove a conversation of which there is a copy. Orchard tries again later, and the copy stays.
- **It cannot leave out the owner's rules for commands** (`rules` in the home of Codex). Tried with a rule that allows a command: it did not leave Orchard's sandbox, because everything outside is denied there. This was tried with 0.179.0, so with rules and any other version the run goes with `exec`.
- **A project with a `.codex` folder goes with `exec`.** What stands there counts as soon as the folder is trusted.
- **It would write into the owner's settings that it trusts the folder** when a conversation begins there. Orchard says for this run that it is trusted, and then nothing is written. Without trust the agent would not get the project's `AGENTS.md`.
- **Its help calls it experimental.** An answer that Orchard does not know, or did not ask for, ends the run, and never makes it more open.

### What Claude Code needs for it

Its input stays open, and the task goes in as the first message. Nothing else changes: the arguments, settings and environment that close a run are the same, and a test compares them.

- **The program does what we need.** Tried with 2.1.354 and a model that the test plays, on a Mac: a message during a command was read in the same turn, right after the command, and only then Claude Code repeated it. One that came while the model gave its last answer got a turn of its own. The first also holds in a conversation that goes on, and one that is gone ends the run at once. As Orchard starts it, a command that asks to leave the sandbox runs inside it all the same and fails there. With settings that would let it out, it is refused. Claude Code asks nobody in either case. The [reference of its SDK](https://code.claude.com/docs/en/agent-sdk/typescript) says the same about the first, and we found nothing that describes the lines of the input.
- **A real model fetches the words.** Tried once on 2026-12-30 with Haiku 5.5 on a plan: told during a command, it let that end, took its messages as its next step, followed them, handed in its result and ended by itself ([the run](https://github.com/Zulbi-Labs/Orchard/issues/557#issuecomment-8226282678)). Orchard starts Claude Code this way even when nobody steers it, because nobody knows beforehand. The one exception is an account paid by use on Linux. Orchard holds it to its gateway, so Claude Code starts as before and hears nothing.
- **Its first result closes the input,** and it ends by itself. If a message came right before the result, it begins one more turn with it. The run ends as that turn does, nothing of the one before counts, and Steer is refused meanwhile. A line that Orchard could not read closes the input too, because it can have been the result, and so does a question from Claude Code, because Orchard has no answer. If Claude Code drops the message, the words still wait in Orchard. So we never wait for an answer to the last message, because an agent that waits for nobody would never end.
