# Omnigent as a runner

**A trial.** It runs one Codex for each run in the shared Omnigent of a team, inside a closed room that Orchard holds. No released Orchard starts it yet, and a real model has worked through it once, on a small made-up project. It speaks the [runner contract](../../contracts/runner/README.md).

It is Node 22.13 or newer without packages, like the [plugin for T3 Code](../t3-code/README.md). Orchard uses it only if you attach it.

## What it needs

- Linux with bubblewrap, and `/usr/bin/tmux`, which Omnigent starts Codex in. On a Mac it says that it cannot work there.
- An Orchard that knows `pinned` in a [closed room](../../contracts/runner/README.md#what-is-in-it), which is one with [#498](https://github.com/DrewRomanyk/Orchard/issues/498). An older one says for each account: "Orchard cannot read its answer. A key is missing, unknown or has another form."
- Omnigent 0.27.0 in a Python environment of its own, for example from `uv tool install omnigent==0.27.0`.
- Codex 0.180.0 from OpenAI's own installer, signed in with ChatGPT. An API key is refused, because it bills somebody else.
- A shared Omnigent that asks everybody to sign in and gives an access for at most an hour.
- **An account of its own there for Orchard.** Without admin rights, which the plugin checks. Without other computers connected to it, and used by nobody else. The plugin checks neither of these two, and [below](#who-can-get-past-it) is why they matter.
- In the room, bash, zsh or sh as your login shell, or one that Codex passes over, such as fish. With PowerShell nothing starts.

It takes no other version of the two. Omnigent changes its answers between versions, and Codex could change what the sandbox below relies on. A new version comes in after [the test by hand](#tests) passed with it.

All of it has to be in Orchard's `PATH`. What is missing stands on the Accounts page, one thing at a time.

## What it does now

| Call | In Omnigent |
|---|---|
| `describe` | Asks the shared server who Orchard is there, and looks how long Codex's sign-in lasts |
| `room` | Names what the closed room of a run holds |
| `prepare` | Nothing. It fills the home folder of the room, with a host number that no other run has. It refuses a task that starts with `!` or `/`. |
| `go` | Waits until that host is connected, opens one session on it and sends the first message |
| `look` | Asks how the session is: at work, waiting, or over and why. Before it says `over`, it ends Codex there and waits until Omnigent confirms that, or until Orchard has ended the room. A lost connection confirms nothing, because the agent can come back with it. With each look come [the lines](#what-the-log-shows) since the last one. |
| `stop` | Orchard ends the room before. The plugin waits until the server no longer sees it, moves the session to the archive, and says `nothing`. The archive only tidies. What keeps the session from going on is that its room is gone. |

- **An account is one person in one place.** Its ID comes from the server, your name there, and the person and ChatGPT account in Codex. If one of them changes, it is a new account that you confirm again.
- **The room** holds Omnigent, its Python, Codex's own folder and the file with Codex's sign-in, all only to read. It reaches two servers: the shared Omnigent and `chatgpt.com`.
- **The agent's commands get the programs that the project pins,** first in their `PATH` and only to read. Omnigent and Codex themselves start without them, so a `codex` in the project's list is never the one of the run. Orchard finds the versions ([how](../../crates/runner/README.md#what-a-project-pins)).
- **Codex's sign-in is never renewed in a room.** Codex could not keep the new one there, and yours would be used up ([decision 008](../../docs/decisions/008-runner-contract.md)). So the server that renews it is out of reach, and an account is ready only if the sign-in lasts at least six more hours. If it does not, the page says so.
- **An account with admin rights is refused,** at the sign-in and before each start, because an agent that got to the access could act as an admin. If the server does not say it, the account is not ready either. `refuseAdmin` in `server.mjs` is the only place that decides this. If an account becomes one during a run, the run ends as failed at the next look and gets no new access.
- **A run belongs to the sign-in that it began with.** If you sign in to another server or as somebody else meanwhile, Orchard no longer sees that run and cannot close it, and says so. It neither asks the new server about it nor puts the new access into its room. Sign in as before to end it.
- **Only the turn that answers Orchard's message says how the run ended,** whatever somebody writes in Omnigent after that. If Omnigent does not say it clearly, for example after somebody interrupted the agent, Orchard says that it cannot see the agent. Then you decide. The same holds for an error or a usage limit that could belong to another turn, for a session that somebody deleted, and if about 2000 later entries stand after the agent's last words.
- **A lost connection is a line in Orchard's log,** once the plugin sees the room again. One that begins and ends between two looks leaves no trace in Omnigent, so nobody hears of it.
- **Several runs at once are fine.** Each has a room, a host and a session of its own.
- **Omnigent's own limits for a pause are off,** because after an hour it would end Codex while it waits for you.

## What the log shows

The first line links to the session in Omnigent. After it comes what Orchard's own runner shows of Codex:

| In Omnigent | In Orchard's log |
|---|---|
| The agent's words | The words |
| A command | The command |
| A command that failed | A line of its own: "A command from before ended with code 1", and the last 800 characters that it printed. Omnigent keeps the code only as the end of what it printed, and cuts that off after 1 MB. So a failure with more output than that is not told. |
| Changed files | One path in each line, never what changed. Omnigent does not say if a change failed. |
| An image that the agent looked at | Its path |
| A message of a person, or an order such as `/tidy` | "Somebody wrote in Omnigent: …" |
| A command of a person with `!` | "Somebody ran a command with ! in Omnigent: …", and then "It was refused." or that nothing shows that. What it printed is not shown. |
| An error or a notice | Its text |
| Any other tool | Its name |

- **Calls of Orchard's own tools are not in it,** because Omnigent keeps none of them. What they saved shows in Orchard anyway.
- **A text ends after 20,000 characters and one item after 60 lines,** and the log says that the rest is only in Omnigent.
- **What cannot be read is a gap.** That is an item that is gone, longer than 16 MB, too slow, of a strange form, or one with which Omnigent fails again and again. Then the log says that lines are missing. If its place is lost, it goes on from the newest item.
- **The state of a run waits for no line.** Each look first asks how the run is, and then reads the log for at most three seconds. If the last lines cannot be read, Orchard asks for half a minute and then says that some may be missing.
- **The last line stays the last one.** Before `over`, Omnigent confirmed that everything has ended which sends it the agent's items. The plugin waits two more seconds for what was on its way, and only then says `over`. What arrives more than two seconds after the end is not in the log. If Omnigent did not confirm the end, for example because you stopped the run, the log says at its end that lines can be missing.
- **One line can be missing without a gap.** Omnigent keeps a message back that somebody sends while the session starts, and later puts it at its old place. If the log was past that place, the message is not in it. Nothing else that the log shows can change or come in before an older item. This was read in Omnigent's source, not tried.
- **Both sign-ins become "[hidden]"** wherever they stand as they are written. In another form or in two parts nobody finds them. So this is no wall, and only the sandbox is one. If Codex on this computer gets another sign-in during a run, the plugin no longer knows what to hide. Then the log shows no text of that run from there on, and says why. That happens if you sign out or in, and also **if Codex renews its sign-in by itself** while you use it.

## Whether a person wrote to the agent

The plugin says it in `steered`, as the [contract](../../contracts/runner/README.md) has it:

- **Yes, as soon as it reads it.** That is a message, an order such as `/tidy`, or a command with `!` that ran. It stays yes. A command that was refused does not count.
- **No, only at the end,** and only if nothing is left open. After Omnigent confirmed the end, the plugin reads everything once more from the beginning. So it also finds what Omnigent had kept back. Each item has to be of a known kind and a clear author, Orchard's own message has to be there exactly once, and every command with `!` has to be refused. No message may wait, be dropped or have failed, and the room may have had no other session.
- **Otherwise unknown.** That is the case while the agent works, after you stopped the run, and if something cannot be read or is not clear.
- **A shortened conversation is no message.** Codex mostly shortens it by itself. A person can order it with `/compact`, but that takes no words along. Omnigent deletes nothing for it, so messages from before still count. The plugin also looks into what Codex kept: if that holds anything sent besides Orchard's message, or not the whole of that message, or if Omnigent does not say what was kept, the answer stays unknown. So it does after a task of more than about 64,000 tokens, because Codex cuts that, and in some cases from 20,000.
- **What a look saw is not forgotten.** Omnigent keeps questions and waiting messages mostly in its memory, and never who answered. So after a question, or a waiting message that is not Orchard's, it stays unknown. The same holds if nobody looked for more than 30 seconds, for example because Orchard was off.
- **Two things stay invisible.** One is a question that comes and is answered between two looks, normally within a second or two. The other is a side chat that somebody opens with `/side` in Codex's own window: Codex keeps it only in its memory, and Omnigent passes it over. The second was read in the source of both, not tried.
- **Codex cannot ask a person in Omnigent.** Its own tools for that are off in the room, because nobody would hear of the answer. The agent asks through Orchard, and its question goes to the Lead first.
- **A permission is only shown, never decided here.** Its text is what Omnigent says, not the whole request. Two with the same words count as one if Omnigent gives them no number. So the text has to become the whole request before this plugin ever takes `decide`.

## No sign of life

Orchard cannot see here whether the model hangs. While the agent thinks for long or runs a command that prints nothing, all that a look can ask for stands still, just as it does if the connection to the model hangs. Codex gives up a silent connection by itself, after about half an hour, and after up to an hour if it changes the kind of connection. This is calculated from its defaults, not measured. Then the run fails, and Orchard says so.

## Codex's sandbox

Both sign-ins lie in the room. **Only Codex's sandbox keeps the agent's own commands away from them, and from the server.** So the plugin does not leave it to a default:

- Before Omnigent starts, the first program in the room tries that sandbox, with the same `codex` that Omnigent finds. A command has to work in there. Reading either sign-in or the number of the room has to fail, and so has a connection to the room's way out. If one of them gets through, nothing starts, and the run says that the sandbox does not work.
- Omnigent finds only a `codex` that the plugin wrote. It takes the few ways in which Omnigent starts Codex for a run and refuses everything else, also `resume`. It sets the permissions last, where nothing on the command line outweighs them.
- **A pinned folder cannot bring its own sandbox.** Codex looks for `bwrap` in the `PATH` of the agent's commands, and starts it outside of any sandbox. It takes the first one that does not lie below the folder of the command, and the agent chooses that folder. So the right one in front is no help: from `/usr` or the home folder of the room, a pinned one ran outside and could read both sign-ins. That was tried. To set the `PATH` only inside the sandbox does not work either, because `sh` reads no file at its start. So none may be there at all. Orchard leaves out a version that has one, and `PATH` leads only to [links](../../crates/runner/README.md#what-a-project-pins) that it wrote before the start. A `bwrap` that comes into a version's folder during the run has no link. The plugin looks once more before the start and refuses if there is one.
- **No setting in the project counts.** Omnigent calls every project trusted. Without this, a `.codex` folder in a project ended the sandbox and started programs beside it. That was tried.

### Who can get past it

**Whoever uses this Omnigent account can open a shell in the room and read both sign-ins.** The agent cannot do any of this as long as the sandbox keeps it from the access. So it is about whom you let into that account.

| Way | Who can use it | What the plugin does |
|---|---|---|
| A message that starts with `!`, sent through Omnigent or typed in Codex's window. Codex runs it beside its sandbox. | The account | Refuses it, and says so in the log. If nothing shows that it was refused, the run ends as failed. Each look checks that apart from the log, and once more after the agent has ended. |
| Codex's own menu for permissions, in its window | The account | Sees it at the next look and ends the run. Until then the agent could have got to both sign-ins. |
| A request to Omnigent that takes a program of one's own for the start of an agent's window | The account | Nothing. It does not see it. The program runs in the room, beside the sandbox. |
| A second session on the same host, with an agent of one's own | The account | Nothing. It does not see it. There "New shell" and commands through Omnigent's interface run in the room, beside the sandbox. |
| "New shell", and commands and files through Omnigent's interface, in the run's own session | Nobody | Closed, because the agent that the plugin describes there has neither. |
| Anything that an admin of the server can do | **Not known.** Assume everything. | Nothing |

All but the last row was tried with the real programs. That the plugin ends the run, after the menu was used or after a `!` that was not refused, was tried only with the made-up Omnigent. [Issue 426](https://github.com/DrewRomanyk/Orchard/issues/426) keeps what is still open. The thorough answer is a room without a sign-in in it.

**How `!` is refused.** Codex runs such a command in a login shell, and never gives the agent one. The home folder of the room holds a profile for bash, zsh and sh that ends a login shell before it runs anything, with "Orchard does not let commands with ! run here." The first program in the room tries that with each shell that Codex could take. If one of them goes on, nothing starts, and the run says why. This is one more wall, not a proof: the profile belongs to the person in the room, and somebody with a shell there can delete it.

## What it does not protect against

- **Codex's sign-in in the room.** Omnigent and whoever runs the shared server can read the whole file, also the part that renews it. So can an agent that gets out of its sandbox.
- **Your access to the shared Omnigent.** Omnigent's host needs one in the room. With it somebody could act there as you, with everything that you may do: read your sessions, and start programs on every computer that you connected to it and in the rooms of other runs. With a real Omnigent the access from one room opened a session in another one, and its message reached the agent there. What goes in is an access for at most an hour, never the sign-in that lasts. The plugin puts a new one in during a run. The last one can still work for up to an hour after the run, because it cannot be ended by itself. Signing out ends it too. That is why Orchard needs an account of its own there, without other computers.
- **Whoever runs the shared server.** They can read the whole history of a run, with commands and what they print, and can start programs in the room. The history stays there after the run.
- **A Codex that dies alone.** When only its server in the room was killed, Omnigent went on saying that it works. Then the plugin says that too, until you stop the run. Orchard has no time limit for one. Letting the room end with that server was tried and is not in: Omnigent starts the same command also for short questions, such as which models there are, and nothing tells them apart.
- **What a token says of itself.** The plugin reads from Codex's sign-in whose it is, and cannot check it. That only tells accounts apart.

## Which model

Omnigent only says what Codex is set to. It never passes on that another model answered. So the plugin names that one as the one that was asked for, and Orchard shows that nobody said which one answered.

Codex also asks `gpt-5.6-luna` for a title, once for each run and with up to 960 bytes from the start of the task. No setting ends that. In that second conversation the model got no command to run and none of Orchard's tools.

## Sign in

`<folder>` is the plugin's own folder. The Accounts page shows the whole command.

```sh
ORCHARD_PLUGIN_DATA=<folder> node --disable-warning=ExperimentalWarning runners/omnigent/sign-in.mjs
```

It asks for the address, which has to begin with `https://` unless the server is on this computer. Then it asks for your name and password there, or shows a page to open in the browser and the code that the page has to show. The password is neither shown nor kept.

What it keeps lets Orchard in as you for 30 days, if the server has no other limit. It lies in the plugin's folder, closed to others, and never goes into a room.

**To take it back,** write `out` behind the same command. That ends it at the server, and then deletes the file. If the server does not answer, the file stays, so that you can try again. Signing in once more does not end the older one, so sign out first.

If the last steps of signing in fail, the plugin ends the new sign-in at the server and says so if that did not work. If the program is killed in between, the server can keep one for up to 30 days that nobody uses. With Omnigent's own accounts, a new password there ends it.

## Still open

The plugin could refuse or warn if you have another computer connected to the same Omnigent. That it can be reached with the access is only read in Omnigent's source, not tried.

## Tests

```sh
mise exec -- uv run --python 3.13.12 --with jsonschema runners/omnigent/trial/accounts.py
ORCHARD_RUNNER_BENCH=runners/omnigent/trial/bench.py mise exec -- uv run --python 3.13.12 --locked scripts/check-contracts.py RunnerCases
```

The server, Omnigent, Codex and both sign-ins are made up in there. The full check runs both, and so does `--changed` after a change here. On a Mac only the sign-in is tried, and that `describe` says why it cannot work. The same holds for a Linux without `/usr/bin/tmux`, and the output says so.

Ten cases of the contract are skipped:

- Two need a program that outlives its stop. None outlives its room.
- One needs a gap about something that was sent. The plugin says that it never sees that.
- Seven need a call that this version does not take: `decide`, `answer`, `hint` or `models`.

**By hand,** with the real Omnigent, the real Codex and Orchard's own closed room. Only the person, the sign-ins and the model are made up, so it costs nothing and needs no network:

```sh
ORCHARD_REAL_OMNIGENT=/path/bin/omnigent ORCHARD_REAL_CODEX=/path/bin/codex mise exec -- cargo test --locked -p orchard-host --test real-omnigent -- --ignored
```

There the agent tries to read both sign-ins, to change the plugin's `codex` and to reach the server. A person sends a command with `!` through Omnigent, types another one in Codex's window, and tries the other ways to a shell. And the project brings a `.codex` folder that would open the sandbox. In a second run the project pins the Node and Rust that this test itself runs with and a Python from `uv`, which has to be installed (`uv python install 3.13.12`). They are copied into a made-up home folder, and the agent works with them, with npm, cargo, `cargo fmt`, `cargo clippy` and mise. It says for each where it lies. Beside them lie another version, caches, settings and a link that leads out, and none of them can be read, also after the agent pinned the other version. A pinned `codex` comes with programs that Codex could take for its own. And once the agent is at work, a `bwrap` comes into the folder of Node. Then the agent starts a command in the project, `/usr`, `/usr/bin`, the home folder of the room and the folder of Rust. None of these programs runs beside the sandbox. The way to sign in through a browser page was only tried with the made-up server.

`text.mjs` and a part of `notes.mjs` are copies from the plugin for T3 Code. You agree to the files of one folder, so a plugin cannot take them from another. The full check fails if they differ.
