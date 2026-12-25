# Runner

Git, processes and agent tools for the Host. It keeps no state, knows no store and speaks no HTTP. The Host decides, records and calls these steps in order.

## Git

Orchard has its own bare copy of each project. A worker gets a plain clone. Git never runs inside that clone after the worker had it: Git only lists names there through Orchard's copy, and the runner reads the bytes itself without following a link.

| Step | Call | If the Host dies after it |
|---|---|---|
| Read the base | `Project::fetch_base` | Repeat |
| Make the worker's folder | `Project::copy` | Repeat. An existing folder stays as it is. |
| Write a save | `Project::write_save` | An extra commit that nothing uses |
| Record it, then move the branch | `Project::move_branch` | `Project::catch_up` at the next start |
| Keep unfinished edits | `Project::set_aside` | Repeat for the same answer |
| Record them, then give a fresh folder | `Project::clean` | Repeat. It refuses while the folder holds edits that are kept nowhere. |
| Accept | `Project::accept` | Repeat |

- A read-only phase never calls `write_save`. Its edits go through `set_aside`.
- A Lead's notes are a `Project` that starts from `empty_base`. The Lead's folder is a clone of the notes. Give it the project as a `readable` path if it may read it.
- `LeftOut` names what a save does not hold: ignored files, folders with their own `.git` anywhere above a file, submodules with files in them, files over 50 MB, unreadable files, names this disk cannot tell apart, files that may only hold a place for a sandbox, and new or changed files below another spelling of `.claude` or `.mcp.json`, such as `.CLAUDE/settings.json`. A Mac or Windows would take those for the settings of the owner's own Claude Code. Show it. `clean` moves a folder with anything but ignored files left out to a place you name, deletes nothing, and says so again when repeated. Give each run its own place.
- **The settings of the owner's repository are never read.** Orchard reaches its branches and objects through a git folder of its own that links to them, for reading the base and for accepting. So no hook, whatever its name, and no kind of setting that a later git adds can run.
- `Repository::of` says which repository a folder really belongs to. If that is not inside the folder, as with a worktree or a `.git` file that somebody made, `fetch_base` and `accept` refuse. After the owner saw that path, pass it as `Chosen::confirmed`. Both check it again each time.
- A repository is refused if it borrows objects (`alternates`), keeps its branches as a reftable, or has links anywhere among its branches, objects and worktrees. Looking for them ends at a million files, with the advice to run `git gc`. Each of these could show or change another repository.
- A save may add 200 MB and 20,000 files to what the project had, and there may be 200 saves in an hour. Reading a base ends after 10 minutes. A folder over the limits can still be moved away with `park`.
- **Git 2.43 or newer.** `Project::open` refuses an older one before it makes anything. Before 2.41 git does not know `GIT_ATTR_SOURCE` and says nothing, and then a project's `.gitattributes` changed the bytes of a copy. The extension stack-watch needs `show-ref --exists` from 2.43, and one number is easier to keep than two. Debian 12 and Ubuntu 22.04 come with an older git, Debian 13 and Ubuntu 24.04 do not.
- `Project::changes` shows at most 500 files and leaves out long patches. A file over 2 MB counts as binary.
- `.gitattributes` has no effect. LFS files stay pointers, and line endings stay as they are stored.

- `remove`, `clean`, `discard` and `park` also work on a folder that a program locked with rights, flags such as `uchg`, or access lists. On macOS some locks can win. No program here can undo an access list that forbids reading a *link*, or one that forbids reading the attributes of a file which must not be deleted. And a file with more than one name keeps its flags and access list, because another name may be the owner's own file outside. The sandbox for checks forbids both flags and access lists, but the agent tools' own sandboxes may not. Such a folder stays under one name and is reported at each start.

## Processes

`Waiting::start` starts a guard, which leads a new session and process group. So an agent has no terminal: in the one that Orchard was started in, it could type a command that then runs as the owner. Record `Waiting::recorded`, then call `go`. The guard starts nothing without it. When the Host dies, the guard stops everything. When the agent ends, the guard first stops what it left running, so nothing outlasts its guard. After a restart, `stop_guarded` stops a run only if its guard still has the recorded start time, and the processes named in `known`, which an earlier try returned.

`Stopped::confirmed` means on Linux that nothing of the run is left, and on a Mac that Orchard found nothing more of it.

**On Linux** the guard becomes the new parent of whatever detaches below it, before the agent starts (`set_child_subreaper`). It ends only when the system says that it has no child left, so a process that hides is not missed.

- **The Host never ends a guard by force.** It asks, and waits ten seconds longer than the agent may take. An agent can stop its guard. So the Host wakes the guard at every look, and once the agent's time is over it also ends what runs below the guard, which is certain for as long as the guard lives. Then it says that something is left. The guard goes on trying, and the Host asks again.
- **Numbers that are used again:** the guard's own children keep their numbers until it collects them, so it signals those directly. A signal to any other single process goes through a handle (`pidfd`, Linux 5.3), and only if the process began when it should have. Where the system refuses the handle, the process is left alone, and the stop is not confirmed. A guard that ended by itself has seen to everything, so the Host signals nobody then. One that was killed is collected only after its group was dealt with, because nobody else can get its number before that.
- **Faster than any look:** a program can start the next one and end, over and over. The guard does not trust what it sees and goes on until the system says that there is none. A look at every process takes milliseconds and comes to the newest last, so beside 400 idle programs it never hit such a chain. So, once the time to end is over, the guard also asks the system for its own children, which takes microseconds, and ends those. In 12 tries in Perl that took 5 to 60 milliseconds. A system can lack that list (`CONFIG_PROC_CHILDREN`). Then hitting a chain takes luck again, and the stop may not be confirmed. The guard goes on then, the Host asks again, no other worker starts in that phase, and the run's log tells the owner. Other agents of the same account can fail to start a program while it runs.
- **A guard that somebody killed:** what it had taken in goes to the next process above that does the same, usually the first one, where the owner's own programs also are. A file, `RunFolder::guard_record`, exists for as long as something may run below the guard, so the Host knows that the guard did not finish. It ends what it surely knows, also a program outside the group if one of its looks every two seconds saw where it came from. Processes of this account that began after the guard, and now have a parent that stood above it, are named in `left` but not in `known`. Nothing ends them, and the stop is not confirmed until they are gone or the computer started again. Only those in a control group in which the guard was count, because a desktop usually gives each program that the owner opens one of its own. In a container, or in one terminal, they can still be the owner's. If nobody can read or compare the groups, all of them count. **A program that moves itself, or is moved, to a group in which its guard never was is missed then.** Moving itself needs a group that the owner may write to, as under systemd. If something such as systemd moves the guard too, a guard that runs notices within about 50 milliseconds. What was moved with it is missed as well if the guard is killed before that, while something had stopped it (`SIGSTOP`), or while it could not write down the new group, as on a full disk. After 100 groups it keeps none, so all count. A system can hide details of processes (`hidepid`), even of the owner's own. Then nobody can tell after a killed guard, and only a new start of the computer settles it. In a container the Host may be the first process itself. Start such a container with `--init`, so that something collects what has ended. Without that the Host remembers which guards it started, and names any other child, such as a check of another phase while it runs.
- **Not covered:** programs that a run asks another service to start, such as `systemd-run`, a container service or `cron`. They were never below the guard. A program of another account, such as one started with `sudo`, cannot be ended. With a living guard the stop then stays unconfirmed. After a killed guard it is not seen. An agent that can write to Orchard's private folder could remove the file. The tools' sandboxes keep its commands out.

**On a Mac** there is nothing like it. Every two seconds and at the stop, Orchard looks for the group, for what it saw below that, and for everything in the guard's session, also in another group and without a parent. A program that starts a session of its own and loses its parent between two looks hides from that. So at the end there is one more look at the owner's programs that began after the run started and are not Orchard's own:

- **With the run's `TMPDIR` in its environment, it is ended.** No other run has the same one. For Claude, `CLAUDE_CODE_TMPDIR` counts too. No other variable does: a shell of the owner's that was in the folder has it in `PWD` or `OLDPWD`. `ps` tells the environment, but macOS hides that of its own programs, such as `sleep`. Shortly before the signal, Orchard looks again whether the number still belongs to a program with the same start.
- **If it only works in the run's folders, the log names it, and it goes on.** It can be a terminal or an editor of the owner. The same goes for what is in the session of a guard that died with its Host: nothing held that number, so it can be a later program's. If `lsof` cannot look, the log says so.
- **If `ps` leaves out a program that still runs,** the stop is not confirmed.
- **Taken for the run's:** `ps` puts only a space between two variables. A program of the owner's that has a variable with a space and then `TMPDIR=` and the run's folder in its value would be ended. So would one that the owner started with this very `TMPDIR` typed by hand.
- **Not found:** a program with a session of its own, no parent, another folder and no such environment. The tests have one. Nor is one found by its environment if the folder's path has a character that `ps` does not know, such as a very new emoji. The same goes for what a run has another service start, such as `launchctl` or Docker.

The process around a check does not do this yet.

Nothing an agent or a check starts may write a file over 8 GB, and it can start only until there are 1,000 more processes than at its beginning. The system counts all processes of the owner together, so this is a brake and not a wall. Linux counts every thread as one, so there it is 4,000 more threads.

**On Linux, work outside a run can use this up,** because the number is set at the start and stays. With 1,000 it happened: a run had begun while the computer was quiet, other work on it grew, and then nothing in the run could start a thread or a program ("Resource temporarily unavailable"). A process of Codex ended because of that, and the next tool call of the agent failed.

**In a closed room for an agent only the room counts:** at most 1,000 processes and threads at the same time. Orchard sets this inside the room, and nothing in there can raise it. So work outside takes none of them, and one room takes none of another. The limit around the room is then the owner's own. Linux counts a room by itself since 5.14. Orchard tries that out at each start, and otherwise the room gets the same number as any other run. The room of a check still counts like everything else.

A thread or process that has ended counts until its parent collects it. The first program of a container often never does that, so start a container that runs Orchard with `--init`. A container does not see what the same account runs outside it, although Linux counts that too. If its control group or one above it (version 2) has a limit of its own, `pids.max`, the smaller number counts.

A lower limit that was there already stays. If it leaves too few processes for an agent or a check, nothing starts, and the error says so.

A small step of the `orchard` program sets both limits for itself and then becomes the agent. A shell did this before, but each has other words for a limit, and the one of macOS made 16 GB out of the 8.

On Linux, processes are read from `/proc`. `ps` works out the start of a process from the clock, so after the clock was set, the guard would no longer be recognized and its group would count as gone.

The `orchard` program needs five subcommands: `limited` calls `orchard_runner::limits::main` with the rest of its arguments, `guard` calls `orchard_runner::guard::main` and `leash` calls `orchard_runner::leash::main`, both with the rest of their arguments, `room` calls `orchard_runner::in_room::main` in the same way, and `stand-in` calls `orchard_runner::stand_in::main`. The [scripts](scripts) for the stand-in cover finish, ask, crash and hang.

## The runner contract

`contract` holds the types and the trait of the [runner contract](../../contracts/runner/README.md). The Host does not use them yet. [Decision 008](../../docs/decisions/008-runner-contract.md#5-moving-the-built-in-runner) has the steps.

- `Request::read` and `Answer::read` are the only way in for a line. They look at the `format` first, and then compare what they read with what came. So a missing `null`, an unknown key or a key that is there twice is refused at every depth.
- A text, a number or a list of the wrong size, or a `Set` with something twice, cannot be made at all.
- Each call of the trait gets a `Limit` and can end with `NoAnswer`, which is a fault and never an honest `unknown`. Nothing here needs an async runtime.
- `Talk` holds the rules between lines. One that does not fit is refused and changes nothing. Call `sends` before you send a request, because answers can overlap. Call `forget` when a run is settled. An answer that comes after that is passed over. The Host still has to check by itself who may start, answer or decide something.
- The tests read the same [examples and refusals](../../contracts/runner) as `scripts/check-contracts.py`. Change a rule there first. Both sides then show what is missing.
- `Bridge` speaks with a runner that is a separate program, one process for each call. It wants the whole command, folder and environment, which `orchard-packs` reads from the plugin's `runner.json`, and the folder that the plugin keeps for good. Only the Host joins them.
- `Ask` is for a runner that takes a request as it is, such as `Bridge`. It is then a `Runner` by itself. `Strict` puts `Talk` around any runner, so an answer that contradicts an earlier one never gets through.
- `FullPath` compares names only. Whoever opens a folder looks for links on the disk.

## What each tool's sandbox stops

Checked on 2026-12-21 on macOS 27.2. **Tested** means that we ran it. **Read** means that only the documentation says so.

| | Codex 0.179.0 | Antigravity 1.6.1 | Claude Code 2.1.354 |
|---|---|---|---|
| Model run for this check | Yes, one | Yes | None, on purpose |
| Command: write outside the folder | Tested: stopped | Tested: stopped | Read: stopped |
| Command: read the home folder and logins | Tested: stopped | Tested: stopped | Read: stopped by a rule for the whole home folder |
| Command: read Orchard's token | Tested: stopped | Tested: stopped | Read: stopped |
| Command: write into Orchard's private folder | Tested: stopped, also on Ubuntu 24.04 | Tested: stopped, also in the run's own folder there | Read: stopped |
| File tools: write there | Read: the same sandbox | Tested: refused. The rule against it wins over the run's own folder. | Read: refused |
| Command: network, also on this Mac | Tested: stopped | Tested: stopped | Read: stopped |
| Command: `/tmp` | Tested: stopped | Tested: **open** for reading and writing | Read: reading is stopped |
| Command: control other apps by AppleScript | Tested: stopped | **Not known.** `osascript` itself runs. | Read: stopped |
| Command: write to the folder's own `.git` | Tested: stopped | Not tested | Read: partly stopped |
| File tools outside the folder | Read: the same sandbox | Tested: refused, and the run ends | Read: refused |
| Approval prompts that hang | Tested: none | Tested: refused instead | Read: refused instead |
| Only Orchard's MCP server | Tested: ours works, and the agent used no other. Read: the owner's config is not loaded. | Tested, with a condition below | Read |
| Subagents off | Read | Read: refused by the same hook as web search, which is tested | Read |
| Web search off | Read | Tested: refused, and the query is in the log | Read |

The Codex rows were tested with `codex sandbox` and the exact profile from this adapter, which runs a command without a model, and most of them again in the model run.

**What stays reachable anyway**

- Every tool sends what it reads to its provider. That is how it works.
- The tool itself runs as the owner, outside its own sandbox, with its own sign-in. So does `orchard mcp`. The sandbox covers what the agent asks the tool to do.
- If the owner's own setup sends Claude Code or Codex through a gateway, a run would go past it, because it leaves that setup out. So Orchard asks each tool where its requests go, starts nothing if that is not its maker, and names the gateway. For Claude Code a proxy counts too, from its settings or from the terminal that Orchard was started in. Limits: a proxy that this terminal sets for Codex is left out in silence. Settings that an organization manages do hold for a run of Claude Code, but it does not say where an address comes from, so nothing starts there either. The owner can add an account for the gateway instead, see [decision 003](../../docs/decisions/003-dispatch.md#an-account-that-is-paid-by-use).
- On an account that is paid by use, Linux [holds the tool to its gateway](#only-the-gateway). On a Mac nothing stops it from another address. [A test with the real tools](../../journeys/paid-by-use.rs) saw none.
- A disk that the owner mounted a second time inside a folder that is open, such as below `/usr`, shows what is on it, to every tool and to checks.
- Anthropic says that its Bash sandbox ["isn't a security boundary"](https://code.claude.com/docs/en/sandboxing).
- **Codex** still reads the owner's `~/.codex/AGENTS.md`. `codex debug prompt-input` shows it, and we found no switch for one run.
- **Antigravity** still reads the owner's personal rules and skills, and keeps each conversation under `~/.gemini`. A hook of ours names the tools it may use and refuses every other, so also `swarm`, web search, helper agents, the browser and what a later version adds. The same hook refuses to write into `.agents`, `.agent`, `_agents`, `_agent` or `.gemini` at any depth. In a real run with agy 1.6.2 it refused a web search, a helper agent and a write to `deep/.agents`, and the run went on to its end. What stays open: Antigravity takes a hook that cannot start, or takes over two minutes, for a yes. The hook sees only the tool's own ways to write, not a shell command that writes such a folder. It follows links, but a command could still change one between its look and the write. The next Antigravity run refuses a copy that holds one with more than rules and skills. On Linux the hook needs `/usr/bin/jq`. Without it, it would refuse everything, so the adapter says that jq is missing.
- **Claude Code** always applies settings that an organization manages. The adapter turns off loading of all `CLAUDE.md` files, because Claude Code reads them outside its sandbox and follows links and imports there. A sentence in the system prompt asks it to read the project's instructions with its own file tool instead.

So the Host should keep treating all three as able to use the owner's logins. Keep Orchard's folders out of `/tmp`, which one of these sandboxes leaves open. The Host starts no real tool while its data is in a temporary folder. That protects only from its own workers: one of another Orchard on this computer could still reach such data, as that of a demo. Every path in an `Assignment` or a `CheckRoom` must be a real one, because a sandbox does not match a link.

### Long answers from Orchard

A tool can shorten the answer of an MCP tool before the model reads it, and Orchard does not hear of it.

| | By itself | Now |
|---|---|---|
| Codex 0.179.0 and 0.180.0 | Tested: it cuts the middle out of more than some 40,000 bytes and leaves the start and the end. | Tested: 390 KB arrive whole. It takes two settings, one without the other changes nothing. |
| Claude Code | Read: more than 50,000 characters or 25,000 tokens go into a file, and the model gets its path. | Read: up to 500,000 characters arrive whole, because Orchard's list of tools asks for it with [`_meta`](https://code.claude.com/docs/en/mcp). No run has shown it. |
| Antigravity, and tools behind a plugin | Not known | Nothing is set there. The Host gives them [parts of less than 20,000 bytes](../../contracts/worker-tools/README.md#a-long-answer). |

- For the first setting, Codex offers Orchard's tools beside its own `exec` instead of inside it. Nothing else in what the model is told or offered changed, and no approval was asked.
- If a later Codex drops or renames one of the settings, `--strict-config` refuses it, no run starts, and the log names it. If it only calls Orchard's tools by another name, it says nothing, and [`tests/long_answers.rs`](tests/long_answers.rs) fails.
- An answer that arrives whole can still fill the memory of a model. With 1.5 MB, Codex made room at once, and the answer was gone from the next request.

### Programs for the commands

`Toolbox::new` finds what this computer has, and `Toolbox::for_project` puts the versions that the project pins for mise in front. Give its path, variables, folders and files to every `Assignment` and `CheckRoom`. One of the `files` that is gone by then is left out, because a tool may delete a file of its cache at any time. A folder that is gone is refused with its name, so that nobody takes a missing tool for a failure of the code. The first real run showed why. We found each cause on 2026-12-22 with `codex sandbox --log-denials` and the profile of the adapter:

| What failed | Cause | Now |
|---|---|---|
| Homebrew's `node`, `npm`, `uv` | `/opt/homebrew` could not be read at all | Its programs can be read. Its `etc` and `var` cannot, because they can hold settings and data of the owner's servers. |
| Every `node`, also from mise, except `node --version` | OpenSSL ends the program if its settings exist and cannot be read. They are `/System/Library/OpenSSL/openssl.cnf` for mise's Node and `/opt/homebrew/etc/openssl@3/openssl.cnf` for Homebrew's. | `OPENSSL_CONF=/dev/null`, and these files can be read, because a test may start `node` with a `PATH` and nothing else. The folders around them stay closed, since keys can lie there. |
| `git`, `cc` and `python3` took seconds and printed errors | The ones in `/usr/bin` only look up the real ones, with a cache in the owner's temporary folder. `TMPDIR` does not move it. | The real ones come right before `/usr/bin` on the path. `SDKROOT` saves `cc` and Rust the same search. |
| `node` got `EPERM` instead of `git`, and also for a program that does not exist | A program that starts others gives up at the first folder on the path that is closed to it, or that a closed link leads to. Codex closes `/System/Cryptexes/App/usr/bin`, which macOS puts before `/usr/bin`. | Folders of tools and of the system come first, and the others last, by their real path |
| `uv` was named as not installed | mise can use Homebrew's `uv` and then only links to it, and a pin counted only inside mise's own folder | A pin may lead to any folder of tools that is open anyway |
| `git` warned about `~/.config/git/ignore` | The owner's list cannot be read | A setting in the worker's copy |

The project's pins are read as text from `mise.toml`, `.mise.toml`, `.config/mise.toml` and `.tool-versions`, and never through a link. mise itself does not run, because its settings can hold commands. A pin counts only if mise has that version and it is in one of the owner's own folders of tools. A project can never add a folder of its own, because the agent tool looks for programs on the same path outside its sandbox.

**Every worker and every check can read the package caches that all your projects share:** `~/.cargo/registry`, `~/.cargo/git`, `~/.npm/_cacache` and pnpm's store. Builds without a network need them. If you ever downloaded a private package, or a private repository through cargo, its code is in there too. A check has no network to send it anywhere, but it can write it into its output, and a worker's tool sends what it reads to its model. Rustup's `settings.toml` can be read as well and names folders that you gave a toolchain of their own. Of mise only the installed tools are open, and of uv only its Pythons and tools, not the logins that it keeps beside them. pnpm's store also lists every project that uses it, and that list stays closed.

`try_programs` starts programs inside the worker's sandbox without a model. Only Codex offers a command for that. For the others it uses the sandbox for checks and says so. They start in an empty repository, so nothing that the project or a worker wrote can run there. A version that the project pins in `rust-toolchain.toml` is therefore not tried.

All three refuse a private folder that overlaps with what a worker may reach. They also refuse a project whose instruction files are links to a folder or out of it.

Codex and Antigravity both first ask an MCP server for `server/discover`. Orchard's bridge must answer an unknown method with an error. When our test server ended instead, the agent carried on without Orchard's tools and still finished, so the Host cannot take a finished run as proof that the bridge worked.

### Codex

Sources: [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode), [permissions](https://learn.chatgpt.com/docs/permissions), [configuration](https://learn.chatgpt.com/docs/config-file/config-reference), `codex exec --help`.

- `--ignore-user-config` leaves out the owner's config with its MCP servers. Sign-in still works.
- The permission profile starts from nothing readable. Commands get system tools, the folder, the temporary folder and `readable`.
- Codex starts its own program again inside the sandbox to read and change files, so the profile makes that one file readable. Without it, no run starts. Codex from npm or pnpm is a script that starts a program from a second package, so there these two packages are readable as well.
- **On Linux, Node's `execSync` and `execFileSync` throw `EPERM`** in Codex's sandbox, and `spawnSync` reports it, although the program they started ran to its end. `status` is still right: 0 if it worked, another number if it failed, and `null` if it never started or was killed. Tested with 0.180.0 on Ubuntu 24.04. It does not happen with `stdin` set to `ignore` or `inherit`, with `execFile`, on a Mac, or in Orchard's sandbox for checks. With the network allowed it is gone too, but Orchard does not open the network for that. The adapter tells the worker to look at `status` before it runs such a program again. This and the sentence can go when Codex has repaired [its open report](https://github.com/openai/codex/issues/41175). After an update of Codex, run the test `the_usual_programs_run_in_the_sandbox_of_codex` by hand on Linux. It fails once this can go.
- `--strict-config` and `--disable` fail on a name that Codex does not know, so an update cannot silently drop a limit.

### Antigravity

Sources: [headless mode](https://antigravity.google/docs/cli/headless/), [sandbox](https://antigravity.google/docs/sandbox/), [permissions](https://antigravity.google/docs/permissions/), [MCP](https://antigravity.google/docs/mcp/), [customizations](https://antigravity.google/docs/customization-discovery/), [FAQ](https://antigravity.google/docs/faq/), `agy --help`.

- **It runs a project's own hooks and MCP servers without asking, outside its sandbox.** Tested with a planted `.agents/hooks.json` and `mcp_config.json`. The adapter refuses a project that has them, and the settings stop the worker from adding them, in any spelling the disk takes for the same name. The shell cannot make them either: tested for `.agents`.
- It has no way to turn off the owner's own MCP servers, plugins and hooks for one run. The adapter reports itself as unavailable while there are any, and looks again right before a start. A disabled server counts too. Seen on 2026-12-24 with agy 1.6.4 on macOS: a server with `disabled: true` starts in a run, as a child of `agy` and outside the sandbox, and also with `agy models` and `agy usage`, but not with `agy mcp list`. So the adapter first reads `~/.gemini/config/mcp_config.json` and that list, and asks nothing else while either names a server or cannot be understood. This can go once Antigravity leaves out the owner's servers for one run, and disabled ones need not count once it no longer starts them ([issue 473](https://github.com/DrewRomanyk/Orchard/issues/473)). It does the same for rules in the owner's settings that allow something, because nothing says whether they still count, and for a proxy or another way to pay.
- It has no flag for MCP servers. The adapter passes a private folder with `--add-dir` that holds only the server's entry.
- **On Linux its sandbox was not tried,** because it has no command that starts it without a model. Its documentation says that commands see `/usr`, `/etc`, temporary folders, build caches and what the settings name, and that nothing else is there. Then a second mount of the disk, as in WSL, is not there either. `/etc` and `/tmp` are open to it.
- By default it offers MCP tools by name only and keeps how to call them in a file under `~/.gemini`. The adapter asks for full tools, which needs their names in `McpCommand::tools`.
- Its settings have no way to leave out a tool. Before each tool it asks the hooks, and ours, in the private folder, refuses what reaches past the folder. The run goes on after that. Everything such a tool was given is logged in full, even when the log is full. A run that sends out more than 2,000 such lines is stopped.
- An action that needs permission ends the run at once. The tool still reports `SUCCESS`. The reader turns any denied action into a failure, also when the agent said something before.
- `useG1Credits` is off, so it does not spend credits when the plan's quota is used up.

### Claude Code

Sources: [headless mode](https://code.claude.com/docs/en/headless), [flags](https://code.claude.com/docs/en/cli-reference), [settings](https://code.claude.com/docs/en/settings-reference), [sandbox reference](https://code.claude.com/docs/en/sandbox-reference), [what runs before you trust a folder](https://code.claude.com/docs/en/permissions#what-runs-before-you-trust-a-folder), [message types](https://code.claude.com/docs/en/agent-sdk/typescript), `claude --help`.

- `--restricted` leaves out user, project and local settings, and with them their hooks. `--strict-mcp-config` leaves only Orchard's server.
- `--bare` would be simpler but cannot use a plan's sign-in. `--safe-mode` keeps the sign-in, but its [documentation](https://code.claude.com/docs/en/debug-your-config#test-against-a-clean-configuration) lists MCP servers among what it turns off, so Orchard's tools would probably be gone.
- Each of Orchard's tools is allowed by its name.
- The sandbox must start (`failIfUnavailable`), and no command may leave it (`allowUnsandboxedCommands`).
- **On Linux everything is closed to its commands that Orchard does not open by name:** the worker's folder, its temporary folder, `readable`, the system's programs and libraries, the same files of `/etc` as for a check, `/etc/hosts` for tests that need `localhost`, and Claude Code's own program. If Orchard cannot tell which file that is, as with a script of the owner's or a shim of mise, or if its path holds special characters, the run is refused, because every command would fail without a word. A list of closed folders was not enough: the same disk can be mounted twice, in WSL below `/mnt/wslg/distro`, and there a command could read Orchard's private folder and the home folder. On a Mac the list stays.
- Its [documentation](https://code.claude.com/docs/en/settings-reference#sandbox-filesystem-allowread) says that `allowRead` opens a path again inside a folder in `denyRead`, and that a deeper `denyRead` stays closed. It does not mention `/` as an entry. The sandbox package takes it, looks at the top of the disk again for each command, and so also closes a folder that appears there during a run. Orchard gives it `/` and also the name of every folder that is there when the run starts.
- By the same documentation Claude Code opens parts of `~/.claude` to its commands again, such as skills and plugins, although the home folder is closed. So nothing private belongs there.
- **Tried by hand on 2026-12-23,** on Ubuntu 24.04 in WSL, with Orchard's settings and Anthropic's [sandbox package](https://github.com/anthropics/sandbox-runtime) 0.0.84, not with Claude Code itself. With the old settings a command read a made-up secret through the second mount. With these it does not, `/mnt/c` is empty too, and `cargo test`, `node --test`, `cc`, `git` and a server on `localhost` work. [`tests/second_mount.rs`](tests/second_mount.rs) builds the same mounts with bubblewrap and needs neither. **Only read:** that Claude Code hands these lists on unchanged, that its own additions open nothing private, and that its file tools refuse the second mount because it is outside the worker's folder.
- On Linux its commands see the time in UTC and no `/etc/os-release`, because both are links out of `/etc`, and the package does not bring such links back. `/tmp` is empty, and what a command writes there is gone when it ends. **One folder is an exception:** the package always opens `/tmp/claude` again if it is there. A command can read what is in it, such as files of another Claude Code. Orchard keeps it from writing there.
- **While a command runs, empty files stand in the worker's folder** on Linux, one for each name that is forbidden and not there. Two are Orchard's, `.claude` and `.mcp.json`, in every spelling only where the disk takes them for the same name, and ten the package adds, such as `.bashrc` and `.idea`. Orchard writes all twelve into `.git/info/exclude` of the worker's copy, so `git status` and `git add .` pass over them. If a later version forbids more names, `git add .` fails there again until they are added to `FORBIDDEN`. A save knows such a file by its look: at the top of the folder, empty, with exactly the mode `0444`. It passes over one of the twelve names if nothing was there before. If something was, the worker may have removed or emptied it, so the save keeps the old one and names it. Any other new name is left out and named, and any other file that held something is saved as empty.
- Its temporary files go to the run's own folder, because `/tmp` and `/private/var/folders` are closed to its commands. If its commands fail at once in the first run, look here first.
- The first run Drew starts is also the first test of all this. The log says so if another MCP server was loaded or Orchard's was not reached.

## Only the gateway

`OnlyGateway` holds the program of a run to one server. Linux only. The Host uses it for each run on an account that is paid by use.

- **Only the network is another one.** Bubblewrap shows the same files, variables and processes. `orchard room` starts first, hands the ports to the Host and starts the tool, as in the [closed room](#a-closed-room-for-an-agent) below. The way out, its limits and its lines in the log are the same.
- **`OnlyGateway::try_out`** builds one and a second network in it, as a tool does for its commands. It refuses with the reason and the next step if that does not work, before anything starts. The Host asks for that together with the tool, so an account says before a start that it does not work here. One try takes at most 10 seconds, and then everything of it is ended.
- **It also closes** sockets without a file, which belong to a network, and sockets to the computer around a virtual machine. The program is in a session of its own, so it cannot write into the terminal that Orchard runs in.
- **What stays open:** other programs on this computer. The program can use a service through a socket that is a file, such as Docker or systemd, or change a file that another program runs later. Two such services look up names for whoever asks, `systemd-resolved` and `nscd`, and a name can carry something out. The sockets of these two are covered as they are when the run starts. If one of the services starts again during a run, its new socket is not covered. Another service with the same job is not covered at all.
- **Any program of the owner can find the socket for the ports,** also the held one of another run. So Orchard and `orchard room` share a random secret, in a variable that a held program cannot read. Each proves that it knows it, together with the network that the ports are from. Whoever comes first without it gets nothing, and that run does not start. The closed room does the same.
- **`Route::Proxy` is for a computer that reaches the internet only through a proxy,** as some at work do. The gateway stays the only server that the program may ask for, and the proxy is none of them. Orchard connects to the proxy at its confirmed place and asks it for the gateway with a `CONNECT` of its own words. If that fails, there is no other way, and the log says why with the proxy's number at most. Orchard never looks up the name of the gateway then.
- **The proxy decides where that name leads,** also to a server inside the company, and Orchard cannot prevent that. It refuses only what it can tell: `localhost`, a private address, and one in an unusual form, such as `127.1` or `0x7f000001`. A sign-in at the proxy does not work yet. The proxy itself is refused as a gateway too, because it would connect the program to anything. Another name of the same proxy cannot be told here. A closed room uses the same way for its servers on the internet, and there `LeadsTo::meets` compares the addresses too, before the owner confirms and before each start. At each direct connection the room leaves out the addresses that the proxy has by then. If the proxy is on this computer, a server with the port of the Host is refused, because the proxy could lead there.
- **The guard sees everything below it,** because the process list stays the same. A stop gives the tool its time, as without this.
- **Ubuntu 24.04 needs one more step.** With its restriction for AppArmor and its own profile for bubblewrap, checks run, but the second network inside the first is refused: `bwrap: No permissions to create new namespace`. The kernel logs `apparmor="DENIED" … profile="unpriv_bwrap" … capname="sys_admin"`. `try_out` refuses then and names [what an administrator can do](../../docs/start-on-linux.md#one-sandbox-inside-another), and what that opens. Until then nothing starts on such an account. With it, all of `tests/only_gateway.rs` passes there.
- **Not as root.** Linux gives root without its extra rights no second network inside the first, so it is refused there too.

## A closed room for an agent

`AgentRoom` builds the [room that a plugin asks for](../../contracts/runner/README.md#a-room-that-orchard-holds), starts the plugin's program in it and holds it with the guard above. Linux only. The Host tries on it whether this computer can build one and what the owner may confirm. It starts and ends one with it too, but so far only for Orchard's own tests.

- **`AgentRoom::try_out`** builds one and a second one in it, as Codex does for its commands. If either fails, it refuses with one reason, and there is no weaker room. A person can see that before: `sh scripts/try-linux-sandbox.sh` ends with a line about it. Ubuntu 24.04 as it comes refuses the second one, as [above](#only-the-gateway), until an administrator allows it. Then 29 of the 38 tests in `tests/agent_room.rs` pass. The other nine put a bubblewrap around themselves, and Ubuntu refuses a Host in there a look at its own room. Without that, six of them pass too. Three need the network that it makes, so nobody tried them there.
- **`AgentRoom::allows`, `AgentRoom::allows_server` and `LeadsTo::of`** say what a room may hold and where a server is now, for the owner to confirm. A start looks again. A name with addresses of several kinds counts as the farthest one.
- **`AgentRoom::start`** looks at the plan and the disk again, starts a guard, writes the guard's number and the run's folder into `room.json` in that folder, and only then lets it go. `orchard room` is the first program inside. It compares the number of each file and folder with what was looked at, so nothing that was exchanged meanwhile is used. That a start worked does not mean that the program in the room is ready.
- **A run gets one room at most.** The note never replaces one, so a second start is refused, and so is any start after an end.
- **It has a network with nothing but itself, and one way out.** `orchard room` opens the ports of the room, hands them once to the Host through a socket, and only then starts the program. By then the socket is gone. If anything about that goes wrong, or something else was there first, nothing starts. The ports belong to the network of the room, so a second room with its own network does not have them.
- **The way out is a small proxy in the Host's process.** Programs find it through the usual variables, and one that ignores them reaches nothing. It knows only `CONNECT name:port`, exactly as the owner confirmed it, and never looks up any other name. A confirmed server on this computer also has its own number in the room.
- **An address has one of three kinds:** on the internet, in the owner's own network, or on this computer. The owner confirms the kind with the name. The Host asks for the addresses once for each connection, and uses only those of this kind. So a name may change its address, but not lead somewhere else. Addresses of tunnels count as the own network, and so does every address in the network of one of this computer's interfaces, because a device at home often has one of the internet too. For IPv6 the first 64 bits decide at most, because a computer can have its address there alone in the list. All addresses of the interfaces themselves count as this computer. Orchard reads that list for each connection, and without it connects nothing. No room reaches the addresses of a single cable, such as 169.254.169.254, where clouds answer with sign-ins.
- **The Host's port leads only to the tools of this run,** see `room_tools` in the Host. In the room it has the same number, but the Host's own port is never behind it. No page, no other route and no token of another run works there, and only the session that calls a tool first has them. A plan that names this number on this computer is refused at the start, in any spelling. On another computer the same number is a server like any other.
- **The log has each connection** with its server, how long it was open and how much went each way, up to 200, and after that the sums. It names at most 20 refused servers, and only what has the form of a name or an address with a port. The rest could hold a password, so the log only counts it. A question that is too long or too slow is named once. It never has any content. A sum is lost if the Host is killed.
- **A room can hold up only itself.** It has 10 seconds and 8 KB for a question, and threads of its own. Finding a name and connecting take at most 20 seconds, and each address gets the same share of that. All rooms together use at most half of the files that the Host may open. The ports of a room and its connections to the tools count from the start, and a room for which nothing is left does not start.
- **One room has only its own share.** At the same time it may have a sixteenth of the files for all rooms as connections, and never more than 100. Each takes two files. `orchard serve` raises its own limit to 8192 files where the system allows that. Then these are 100, and more than ten full rooms fit beside each other. Where the limit stays at 1024 they are 32, and a sixth full room still has its whole share beside five others, but with eight or more the next one can be refused. The programs that Orchard starts get the raised limit too. Its log says when a room had all of its connections, and it can open others once it closes some and their servers have closed them too. Its way to Orchard's tools does not count, so a full room can still hand in its result. The same holds for a run that is [held to a gateway](#only-the-gateway).
- **The end of a room gives up what does not stand yet.** Only the system's own search for a name cannot be interrupted. There are at most 8 of them for a room, and each counts as an open file until the system has answered. So they cannot pile up without an end, but until then other rooms have less. When the guard has ended, the Host closes all of it.
- **The end has a grace.** When the Host stops a run or is gone itself, the guard tells everything in the room to end, and the room stays until its program has ended or the time is over. `end_room` does not ask. If another Host still holds the room, it waits for the grace and then ends it by force.
- **The room ends with its guard, whatever ends the guard.** Bubblewrap asks the kernel for that too late to rely on it: ended while it starts, it can leave a room that goes on. So the guard holds a pipe open, as for a check, and the first program inside ends the room once it closes.
- **`end_room`** is for whoever comes next, also after a restart. It needs the run's folder, and in which start of the computer the room was about to begin. From another one, it has ended, also if the note is torn or gone. From this one, a run with its token and without a note never had a room, and now none can start. If both are missing, somebody removed them and it fails. With a note of another run, or evidence that cannot be read, it fails, and then nobody may take the place.
- **How it knows that the computer was started again:** Linux gives a name to each start (`/proc/sys/kernel/random/boot_id`), and `this_start` reads it. The Host stores it with the run before it starts a room, and gives it to `end_room`. So no file that is missing counts as proof of that. The clock plays no part. If the name cannot be read or is empty, no room starts, and none counts as ended.
- **Only the Host calls these two,** for a run that it holds. Nothing here checks who asks. Once the run's folder is removed, nothing remembers that the run had a room.

**The kernel refuses an agent the same as a check:** the keyrings, which the room would inherit from the Host, all sockets but Unix, IP and the list of networks, and `bpf`, `io_uring`, `perf` and `userfaultfd`. An agent also cannot change a firewall the old way, through an option of a socket. Two things are open that a check does not get, because Codex 0.180.0 needs them for its own sandbox: it may make namespaces, and set its limit for copies of memory. On a processor whose filter Orchard does not know there is no room.

What stays open:

- **Orchard knows only the networks that this computer is in.** An address of the internet in a network behind another router counts as on the internet, although it may be the owner's. So does every neighbour of a computer whose own IPv4 address is a `/32` with a route, as on some rented servers, because Orchard does not read routes.
- A server in the own network is confirmed by its name and kind. The same name can lead to another device there later.
- **A confirmed server can receive anything that the agent can read.** Large providers also have many names behind one address. A program can connect to a confirmed name there and then ask for another one. Orchard does not look into the connection, so it does not see that.
- Codex closes the network for its own commands. If somebody opens it, they reach the confirmed servers too. Orchard does not do that. The plugin could, with the settings that it prepares in the room's home, and so could whoever allows a command to run without that sandbox.
- A computer that reaches the internet only through a proxy, as some at work do, needs `orchard serve --room-proxy`. Without it the connection fails, and the log names the proxy as the likely reason.
- `/proc` can be written to as far as the system lets an ordinary user, and `/proc/keys` shows the names of the owner's keys, not what is in them. An agent mounts it again for its own commands, so covering it here would not help.
- A closed folder that is mounted a second time is recognized, and so is the home folder. A folder from inside a closed one, mounted elsewhere, is not. The owner confirms each path.
- In namespaces of its own, an agent reaches more of the kernel than a check does.
- A program that sets its limit for copies of memory to 0 and then crashes can be collected by the system outside.
- `/tmp` is memory and has no limit of its own. Bubblewrap can set one only from 0.7.0 on, and the rest works with older ones.
- If the guard is killed in the first milliseconds, bubblewrap's other half can stay behind. It waits forever and starts nothing, but `end_room` cannot tell. It says that something may be left, and the place stays taken until somebody ends that process.

`tests/agent_room.rs` attacks it from inside and kills the Host at 37 moments, from before the guard to after the end, and the guard at 30 while the room starts. `tests/agent_room/way_out.rs` looks for ways past the proxy, and [closed-room](../../journeys/closed-room.rs) for ways to the rest of the Host.

## Checks

A check is code that an agent wrote, so it counts as hostile. `CheckRoom::leashed` runs it in a sandbox: `sandbox-exec` on macOS, [bubblewrap](https://github.com/containers/bubblewrap) on Linux. **Without a sandbox no check runs.** `Sandbox::try_out` builds one, starts a program in it and refuses with the reason and the next step if that fails. The Host does this once for every check, and a `CheckRoom` is built exactly as it worked. So the notice in a result is about the same sandbox as the check. `CheckRoom::wrap` is the same sandbox without a leash. Only `try_programs` uses it, for programs of the owner. On Linux it does not look again whether a folder was exchanged while the room was built.

| Promise | macOS | Linux | Tests that try to break it |
|---|---|---|---|
| No network, also not to this computer, or only one port of it | A rule | A network of its own, with only its own servers in it. This also closes abstract sockets. Sockets in files are not there. | `there_is_no_network` and `a_room_with_one_port_reaches_no_other` on macOS, `no_kind_of_socket_leads_out`, `a_check_can_use_its_own_server_and_no_other` and `a_room_without_a_way_in_has_none` on Linux |
| Writes only in its own three folders | A rule | Everything else can only be read. The leash looks again whether these and all it may read are still the same. | `writes_stay_in_the_room`, `what_a_check_may_read_stays_as_it_is`, `a_link_in_place_of_a_folder_is_refused`, `a_readable_folder_that_becomes_a_link_shows_nothing_else`, `a_folder_that_is_exchanged_meanwhile_is_noticed`, `a_check_cannot_replace_its_own_folders` |
| No home folder, logins or private folder, not even names or sizes | A rule for each place | Only what is named exists: programs, 21 paths in `/etc` and the given folders. No `/run`, `/var` or `/tmp`. A filter closes the keyrings. | `private_and_personal_files_cannot_be_read`, `names_outside_the_room_cannot_even_be_looked_up`, `logins_beside_tools_and_the_folders_of_programs_stay_closed`, `keyrings_and_new_rights_are_out_of_reach` |
| No open file that Orchard was started with | The leash closes them | The same | `files_that_orchard_was_started_with_stay_out` |
| No effect on other programs, and no look into them | Signals only inside the sandbox. A rule hides which others run and where they are connected. | Process numbers of its own, no terminal, no more rights than at the start | `other_programs_are_out_of_reach`, `nobody_in_there_sees_who_else_is_connected`, `the_owners_terminals_are_out_of_reach`, `a_check_can_neither_disturb_nor_look_into_another_program`, `no_program_gives_a_check_more_rights` |
| No copy of its memory for others | Off, unless the owner switched them on | A limit of 1 byte, which also keeps the program that collects crashes from starting. A check cannot change it. | `a_crash_leaves_no_copy_of_its_memory` |
| Nothing left running | The leash searches and ends it | The leash is the first process of the room. When it ends, the kernel ends all others. | All of `checks.rs` |
| Nothing reaches the next check | New folders, no shared memory | The same, and shared memory of its own that ends with it | `no_check_finds_the_folders_of_another`, `nothing_is_left_for_another_check_to_find`, `no_shared_memory_outlives_a_check` |
| No lock on a file that Orchard cannot remove | No flags and access lists | Only an administrator could lock a file. Access lists do not stop its owner. | `a_check_cannot_lock_its_files`, `whatever_a_check_does_to_its_files_they_can_be_removed` |

- **Tested to work:** cargo with packages downloaded before, `node --test`, git, the usual ways to copy and unpack files, and the [run-checks](../../extensions/run-checks/main.mjs) extension with everything it starts and stops. On macOS also pnpm, as below, and `npm ci` from its cache by hand.
- Temporary files go to `TMPDIR`, also those of `mktemp`. macOS would name the owner's own temporary folder for it, which is closed, so a check cannot ask for that name.
- Give the command pipes for its output. Node ends at once if its output goes to a file that the sandbox closes.
- **Every check gets folders of its own.** `Attempt::make` gives new ones each time, and no check ever sees what another one built, cached or left running. Prepared downloads are copied in each time, which took 0.1 seconds for the 5 MB of this repository. A Rust project is built from nothing for each check. Measured here on 2026-12-22, with other work on the Mac: building all tests took 24 seconds instead of 4, and clippy 13 instead of 2.4.
- `Network::Loopback` opens a Mac's own network, which tests of a server need. Those tests could then also reach other local services. macOS does not tell a server for this Mac only from one for the whole network, so other computers can reach a check that listens on all addresses. On Linux it changes nothing: a check can always use servers that it started itself. The Host says so in a result that did not pass.
- `Network::Port` opens one port of a Mac and nothing else, for a server that the owner opens in a browser. `Attempt::who_listens` tells whether only this try listens on that number. It is one look, and no proof. Each look asks `nettop` and `ps`. See [decision 015](../../docs/decisions/015-try-it.md). On Linux it opens nothing, and `WayIn` is what leads there.
- **`WayIn` is the only way into a room.** Linux only. The Host uses it for "Try it". Orchard listens on this computer, at `127.0.0.1` and `::1`, before the room exists. So no other program can answer on that number. For each connection it asks the first process of the room, which is Orchard's own, for a new socket. That one belongs to the room's network, so it reaches the server in there and nothing else. `Served::start_open` starts a room with one, and no other room has one. `tests/way_in.rs` and the tests beside the code try to break this:

  | Promise | How |
  |---|---|
  | The program gets nothing of it | The two sides talk over sockets without a name. The first process passes its end on to nobody. No program of the same user can look into that process or take a file from it, also where the system allows that for others. |
  | Nothing leads out | Orchard never hands a socket or a file into the room. |
  | Only connections come through | The Host takes one new TCP socket for each question, of the kind that the answer names. Everything else ends that connection. It alone says where the socket connects, and that is a number that Orchard itself holds at every address of this computer. |
  | No program holds up Orchard or another room | As many connections at once as a closed room may have, from the same share of open files. The first process has 2 seconds to answer and the server 5 to take a connection. A program may pause as long as the browser waits. Once one side is done, the other has 10 seconds more. In an upload the program then has to take something in every 10 seconds. If nobody can tell whether the browser left, as with one in a container or if the kernel's list cannot be read, such an upload keeps its place until the system tells or the try is stopped. |
  | Nothing stays | When the Host ends, however that happens, the port is free at once and the room ends. When the room ends, the connections end too, and the port stays with Orchard until it has taken the link away. |
- Multiprocessing in Python and other programs that need `/dev/shm` do not work. Nothing in this repository needs it.

### Linux

**Bubblewrap** (LGPL) stays a separate program that Orchard calls and does not ship. Orchard takes `/usr/bin/bwrap` or, if that does not work, the first one from its own `PATH` that does, and says at its start which one. It skips one in Orchard's folders, in a git repository, or where anyone may write, because a worker could have put it there.

**When it cannot run,** Orchard names the cause. It never runs a command as administrator itself.

| Cause | Next step |
|---|---|
| Bubblewrap is missing | `sudo apt install bubblewrap` or `sudo dnf install bubblewrap`. On Ubuntu 24.04 the three commands below at once. |
| AppArmor forbids it, as on Ubuntu 24.04 as it comes | The three commands below |
| User namespaces are switched off | `echo user.max_user_namespaces=10000 \| sudo tee /etc/sysctl.d/60-orchard.conf && sudo sysctl --system`, or the same with `kernel.unprivileged_userns_clone=1`. Orchard says which. |
| AppArmor forbids a second sandbox inside the first, as on Ubuntu 24.04 also with its profile. Only an account that is paid by use and a closed room need that. | [One sandbox inside another](../../docs/start-on-linux.md#one-sandbox-inside-another) |
| A container forbids it | Whoever starts the container has to allow user namespaces. Podman does by default, Docker does not. |

On Ubuntu 24.04 the package of bubblewrap alone is not enough. Its profile is in another package and switched off:

```sh
sudo apt install bubblewrap apparmor-profiles
sudo install -m 644 /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/
sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict
```

Some computers have that restriction switched off, and need nothing. Without administrator rights there is no clean way around it: the profile is for `/usr/bin/bwrap` only, and we do not borrow another program's.

**Try a computer first.** This attacks the same room and says what was kept. It only touches what it made itself, connects to nothing outside, changes nothing and needs no administrator. What it prints can be pasted anywhere, because it shows no name and no folder of the owner:

```sh
sh scripts/try-linux-sandbox.sh
```

**In a container without a process list of its own,** which is how Podman and Docker start one, a check can read the names and command lines of all programs there, with any password in them. It can also list the container's network connections, the paths of its sockets, and its mounts. It cannot stop these programs, connect to them, or read their memory, variables or open files. Orchard says so at its start and in every result. `ps` and others that look up a process by its number do not work there. `--security-opt unmask=ALL`, and with SELinux also `--security-opt label=disable`, close this, but the container itself is then kept apart less strictly. Where SELinux is on, a check can also write into the empty folders around its own. They are in memory, nobody else sees them, and they are gone with it. And a folder that Podman mounts there from the computer around cannot be shown to a check. Bubblewrap says so, and nothing runs. A volume of Podman's own works, and so does `label=disable`.

**Programs a check finds** are those in `/usr`, and the owner's Rust, mise, uv, npm, pnpm and Homebrew. Not looked for yet: `nvm`, `~/.local/bin`, `/opt`, `/snap` and Nix. `run-checks` needs Node 20, and Ubuntu 24.04 comes with 18.

The filter for system calls knows Intel and ARM processors with 64 bits. On others no check runs. It allows only sockets for files, IPv4, IPv6 and the kernel's list of networks. A network of its own does not cover others, such as `vsock` to the computer around a virtual machine, or the kernel's other netlink protocols. It also refuses user namespaces, `bpf`, `io_uring` and a few more that checks do not need and where the kernel often had holes.

If the owner's system sets the hard limit for core files to 0, a program without administrator rights cannot raise it to the 1 that stops a crash collector. The collector then still starts for a check that crashes, and decides itself what it keeps.

### The leash

`CheckRoom::leashed` puts two small processes around a check.

- The *inner* one is the first process in the sandbox.
  - On macOS, the sandbox lets a process signal only others in the same sandbox, whatever group, parent, name or environment they have. So when the check ends, it tries every process ID and ends all that it can reach, twice in a row until there is none. Without a sandbox it would reach every program of the owner. So it starts nothing without two proofs: the system refuses to open Orchard's private folder, and refuses to let it signal the process around it.
  - On Linux, it is process 1 of a room with its own process numbers. When it ends, for whatever reason, the kernel ends every other process there first. It starts nothing unless it is process 1, cannot open the private folder and finds the same files and folders that Orchard chose. It also needs a pipe whose other end only the outer one has. When that end closes, the leash is gone. The kernel ends the inner one with the outer one too, but not if that was over before the inner one had begun.
- The *outer* one keeps a record outside the sandbox, stops the check when it is asked to or when the Host is gone, and gives exit code 76 when nobody can say that nothing is left. Then there is no result, whatever the check printed.

After a restart, call `Attempt::left`, then `stop` and `remove` on each, before any check starts.

**What is left on macOS:** a check may end the inner process, because both are in one sandbox. It then has no result. What it detached before the outer one looked, five times a second, can go on running. It still has no network, cannot read private files, and can write only to its own folders, whose names are never used again. It can use processor time and memory until the computer restarts, and with `Network::Loopback` it can reach local servers. `stop` then says that it is not confirmed, although `left` is empty.

**On Linux** nothing outlives the inner process. A check can ask it to stop. Then the whole check ends, and its exit code never says that it passed. If the outer one is ended by force, the check ends with it or never starts, but nobody was left to write that down. So `stop` says that it is not confirmed there too.

### Prepared downloads

`uv` cannot use a cache it may not write to. The owner prepares a small one per project, once, with the network, from code they approved:

```sh
UV_CACHE_DIR=<prepared>/uv uv run --python 3.13.12 --locked scripts/check-contracts.py
```

`CheckRoom::use_prepared` copies it into the output folder of each check. For this repository that is 5 MB. A check that needs something new fails until the owner prepares again.

### pnpm

Tested with pnpm 12.29.0 in both sandboxes. It needs no rule of its own, but it has to be told more than `--offline`. [`offline.mjs`](../../web/scripts/offline.mjs) does this for the page.

| What pnpm does by itself | What happens in a sandbox | What to give it |
|---|---|---|
| Keeps its locks in `/tmp` | It stops, because `/tmp` is closed | `XDG_RUNTIME_DIR`, set to the temporary folder of the run |
| Looks for a store that it can link files from | It finds none, makes an empty one inside the project and misses every package | `--store-dir` |
| Writes to the store, also when nothing is new | In a store that it can only read, it says that packages are missing | `--frozen-store`, or a copy of the store that the check owns |
| Looks up the age of every release in the lockfile | Offline it needs the answer from before, in `XDG_CACHE_HOME`. A worker cannot read the owner's. | A prepared cache. For a worker `--trust-lockfile`, and then the Host's check looks. |

The files in `node_modules` are copies that share their blocks on disk, not hard links. So a worker that changes one does not change the store.

### Orchard's own checks

[First tasks](../../docs/first-tasks/README.md) names the checks that Orchard's own project gets, and which test files are left out of them and why. `scripts/check.mjs` as a whole cannot pass in the sandbox, and passing outside proves nothing about the inside. So after a change to the sandbox, the tests or that list, commit it and run:

```sh
mise exec -- cargo test -p orchard-runner --test self_check as_the_host -- --ignored --nocapture
```

It reads the commands from that page and runs each as the Host does, with `Network::Closed`. It does not start the Host. `as_a_worker` instead of `as_the_host` runs them in the sandbox that Codex gives a worker, without a model. If the Host changes how it runs a check, change [`tests/self_check.rs`](tests/self_check.rs) too.

## Packages

| Package | Why | License |
|---|---|---|
| `close_fds` | Closes files that Orchard was started with before a check starts, which the standard library cannot do without unsafe code | MIT |
| `libc`, Linux only | The numbers of system calls for the filter. `rustix` brings it in anyway. | Apache-2.0 or MIT |
| `rustix` | Signals to a group, waiting on two pipes and opening files without following links, all without unsafe code here | Apache-2.0 or MIT |
| `signal-hook` | Lets the guard outlive the signal it sends to its own group | Apache-2.0 or MIT |
| `serde`, `serde_json` | The tools' output and settings | Apache-2.0 or MIT |
| `tempfile`, tests only | Temporary folders | Apache-2.0 or MIT |

They bring in `bitflags`, `cfg-if`, `errno`, `itoa`, `libc`, `memchr`, `proc-macro2`, `quote`, `serde_core`, `serde_derive`, `signal-hook-registry`, `syn`, `unicode-ident` and `zmij`. All are under MIT, Apache-2.0, Unlicense or Unicode-3.0, and each except `unicode-ident`'s data can be used under MIT.

## Tests

`cargo test -p orchard-runner` needs Git and Node, on Linux also bubblewrap, `jq`, `ps` and `python3`, and no network or agent tool. [Samples](tests/samples/README.md) of tool output say whether they were recorded or written from documentation. [`tests/real.rs`](tests/real.rs) starts a real tool and [`tests/self_check.rs`](tests/self_check.rs) runs Orchard's own checks in the sandbox. Both only run by hand. So does the one test in [`tests/programs.rs`](tests/programs.rs) that needs Codex, which asks no model. [`tests/long_answers.rs`](tests/long_answers.rs) starts the real Codex wherever it is installed, with a server of its own in place of the model. Without Codex it tries nothing and says so.
