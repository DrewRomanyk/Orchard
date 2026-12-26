# Runner

Git, processes, sandboxes and agent tools for the Host. It keeps no state, knows no store and speaks no HTTP. The Host decides, records and calls. This page says what holds, what does not and what an administrator can do. The reasons are in [decision 008](../../docs/decisions/008-runner-contract.md), and the details beside the code.

## Git

Orchard has its own bare copy of each project. A worker gets a plain clone. Git never runs inside that clone after the worker had it: the runner reads the bytes itself and follows no link.

| Step | Call | If the Host dies after it |
|---|---|---|
| Read the base | `Project::fetch_base` | Repeat |
| Make the worker's folder | `Project::copy` | Repeat. An existing folder stays as it is. |
| Write a save | `Project::write_save` | An extra commit that nothing uses |
| Record it, then move the branch | `Project::move_branch` | `Project::catch_up` at the next start |
| Keep unfinished edits | `Project::set_aside` | Repeat for the same answer |
| Record them, then give a fresh folder | `Project::clean` | Repeat. It refuses while the folder holds edits that are kept nowhere. |
| Accept | `Project::accept` | Repeat |

- A phase that only reads never calls `write_save`. Its edits go through `set_aside`.
- **The settings and hooks of the owner's repository are never read.** Orchard reaches its branches and objects through a git folder of its own.
- `Repository::of` says where a folder really belongs. If that is outside the folder, as with a worktree, `fetch_base` and `accept` refuse until the owner saw that path (`Chosen::confirmed`).
- Refused: a repository that borrows objects (`alternates`), keeps its branches as a reftable, or has links among its branches, objects and worktrees. Each could show or change another repository.
- `LeftOut` names what a save does not hold, such as files over 50 MB or `.CLAUDE/settings.json`, which a Mac takes for the owner's own settings. Show it. `clean` moves a folder with such files away and deletes nothing.
- A save may add 200 MB and 20,000 files, and there may be 200 in an hour. `.gitattributes` has no effect, and LFS files stay pointers.
- **Git 2.43 or newer.** Before 2.41 git passes over `GIT_ATTR_SOURCE` without a word. Debian 12 and Ubuntu 22.04 are too old.
- On a Mac some locks on files cannot be undone. Such a folder stays under one name and is reported at each start.

## Processes

`Waiting::start` starts a guard in a session of its own, so an agent has no terminal to type into. Record `Waiting::recorded`, then call `go`: the guard starts nothing without it. When the Host dies or the agent ends, the guard ends everything below it. After a restart, `stop_guarded` stops a run only if its guard still has the recorded start time.

**On Linux `Stopped::confirmed` means that nothing of the run is left.** The guard becomes the parent of whatever detaches below it, and ends only when the system says that it has no child. Not covered:

- What another service starts for a run, such as `systemd-run`, Docker or `cron`.
- A guard that somebody killed. The Host then ends what it surely knows, and names other programs that could be the run's without ending them, because they can be the owner's. The stop stays unconfirmed until they are gone or the computer started again, which is the only way if the system hides processes (`hidepid`). A program that left the guard's control group is missed, and so is one that was moved together with a guard that could not notice it any more.
- In a container, start it with `--init`, so that something collects what has ended.

**On a Mac it means that Orchard found nothing more.** It looks every two seconds and at the stop. A program that detached between two looks is ended if it has the run's `TMPDIR`. If it only works in the run's folders, the log names it. One with neither trace is [not found](../../docs/decisions/008-runner-contract.md#2-what-the-built-in-runner-can-promise).

**Limits:** no file over 8 GB, and 1,000 more processes than when the run began, on Linux 4,000 more threads. The system counts all programs of the owner together, so other work on the computer can use this up, and then the agent sees "Resource temporarily unavailable". Only a closed room for an agent counts for itself, from Linux 5.14 on: 1,000 for each. In a container `pids.max` counts too.

The `orchard` program has a subcommand for each helper process: `limited`, `guard`, `leash`, `room` and `stand-in`. The [scripts](scripts) for the stand-in cover finish, ask, crash and hang.

## The runner contract

`contract` holds the types and the trait of the [runner contract](../../contracts/runner/README.md). The Host uses them for plugins, not yet for the tools here ([issue 489](https://github.com/DrewRomanyk/Orchard/issues/489)).

- `Request::read` and `Answer::read` are the only way in for a line. `Talk` holds the rules between lines, and `Strict` puts it around any runner.
- `NoAnswer` is a fault, and never an honest `unknown`.
- `Bridge` speaks with a separate program, one process for each call.
- The tests read the same examples as `scripts/check-contracts.py`. Change a rule there first.

## What each tool's sandbox stops

Checked on 2026-12-21 on macOS 27.2 with Codex 0.179.0, Antigravity 1.6.1 and Claude Code 2.1.354. **Tested** means that we ran it, **read** that only the documentation says so. No Claude Code model ran for this.

| | Codex | Antigravity | Claude Code |
|---|---|---|---|
| Commands: write outside the folder, read the home folder, logins or Orchard's token, use the network | Tested: stopped | Tested: stopped | Read: stopped |
| Commands: write into Orchard's private folder | Tested: stopped, also on Ubuntu 24.04 | Tested: stopped, also there | Read: stopped |
| Commands: `/tmp` | Tested: stopped | Tested: **open** | Read: reading is stopped |
| Commands: control other apps by AppleScript | Tested: stopped | **Not known** | Read: stopped |
| Commands: write to the folder's own `.git` | Tested: stopped | Not tested | Read: partly stopped |
| File tools outside the folder | Read: stopped | Tested: refused, and the run ends | Read: refused |
| Approval prompts that hang | Tested: none | Tested: refused instead | Read: refused instead |
| Only Orchard's MCP server | Tested | Tested, if the owner has none | Read |
| Subagents and web search off | Read | Web search tested, subagents read | Read |

**What stays reachable anyway**

- Every tool sends what it reads to its provider.
- The tool itself runs as the owner, outside its own sandbox, with its own sign-in. The sandbox covers what the agent asks the tool to do.
- A run leaves the owner's own setup out, so it would also go past a gateway in there. Orchard asks each tool where its requests go and starts nothing if that is not its maker. It cannot see a proxy that the terminal sets for Codex. For a gateway the owner adds [an account that is paid by use](../../docs/decisions/003-dispatch.md#an-account-that-is-paid-by-use). Linux [holds the tool to it](#only-the-gateway), a Mac does not.
- A disk that is mounted a second time inside an open folder, such as below `/usr`, shows what is on it.
- Anthropic says that its Bash sandbox ["isn't a security boundary"](https://code.claude.com/docs/en/sandboxing).
- **Codex** still reads the owner's `~/.codex/AGENTS.md`.
- **Antigravity** still reads the owner's personal rules and skills, and keeps each conversation under `~/.gemini`.
- **Claude Code** always applies settings that an organization manages.

### Long answers from Orchard

A tool can shorten an answer before the model reads it, and Orchard does not hear of it.

| | By itself | Now |
|---|---|---|
| Codex 0.180.0 | Tested: cuts the middle out of more than some 40,000 bytes | Tested: 390 KB arrive whole |
| Claude Code | Read: more than 50,000 characters go into a file | Read: up to 500,000 arrive whole |
| Antigravity, and tools behind a plugin | Not known | [Parts of less than 20,000 bytes](../../contracts/worker-tools/README.md#a-long-answer) |

A whole answer can still fill the memory of a model: Codex dropped one of 1.5 MB at once. If a later Codex calls Orchard's tools by another name, only [`tests/long_answers.rs`](tests/long_answers.rs) notices.

### Programs for the commands

`Toolbox` finds what this computer has, and puts the versions first that the project pins for mise. It [reads the pins itself](#what-a-project-pins) and never lets mise look into the project, because a worker can write commands there. A pin counts only if mise has that version in one of the owner's own folders of tools. If a program works in the terminal but not for a worker, look at [`toolbox.rs`](src/toolbox.rs): most causes were a closed folder on the path or a file that the program reads at its start.

**Every worker and check can read the package caches that all your projects share:** `~/.cargo/registry`, `~/.cargo/git`, `~/.npm/_cacache` and pnpm's store. Builds without a network need them. The code of a private package that you ever downloaded is in there too. Logins beside them stay closed.

An agent carries on without Orchard's tools if the bridge does not start, so a run that finished proves nothing about them.

### Codex

Sources: [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode), [permissions](https://learn.chatgpt.com/docs/permissions), [configuration](https://learn.chatgpt.com/docs/config-file/config-reference).

- `--strict-config` and `--disable` fail on a name that Codex does not know, so an update cannot drop a limit in silence.
- **On Linux, Node's `execSync` and `execFileSync` throw `EPERM`** in its sandbox although the program ran to its end. `status` is still right. The adapter tells the worker. This can go when [Codex has repaired it](https://github.com/openai/codex/issues/41175): then the test `the_usual_programs_run_in_the_sandbox_of_codex` fails, which runs only by hand.

### Antigravity

Sources: [headless mode](https://antigravity.google/docs/cli/headless/), [sandbox](https://antigravity.google/docs/sandbox/), [permissions](https://antigravity.google/docs/permissions/), [MCP](https://antigravity.google/docs/mcp/), [customizations](https://antigravity.google/docs/customization-discovery/).

- **It runs a project's own hooks and MCP servers without asking, outside its sandbox.** The adapter refuses a project that has them, and a worker cannot add them.
- **It cannot leave out the owner's own MCP servers, plugins and hooks for one run,** also not disabled ones, which agy 1.6.4 still starts. The adapter is unavailable while there are any ([issue 473](https://github.com/DrewRomanyk/Orchard/issues/473)).
- A hook of ours names the tools it may use and refuses every other. Antigravity takes a hook that cannot start, or takes over two minutes, for a yes. **The hook** does not see what a shell command writes. The sandbox stopped that for `.agents`, the only folder of its settings that was tested, and the next run refuses a copy that holds more there than rules and skills. On Linux the hook needs `/usr/bin/jq`.
- An action that needs permission ends the run, and the tool still reports `SUCCESS`. The reader makes a failure of it.
- `useG1Credits` is off, so it spends no credits when the plan is used up.
- On Linux its sandbox was not tried, because no command starts it without a model.

### Claude Code

Sources: [headless mode](https://code.claude.com/docs/en/headless), [flags](https://code.claude.com/docs/en/cli-reference), [settings](https://code.claude.com/docs/en/settings-reference), [sandbox reference](https://code.claude.com/docs/en/sandbox-reference).

- It reads no `CLAUDE.md` by itself, because it would do so outside its sandbox and follow links there. The system prompt asks it to read the project's instructions with its file tool.
- **On Linux everything is closed to its commands that Orchard does not open by name.** A list of closed folders was not enough: WSL mounts the disk a second time below `/mnt/wslg/distro`. This was tried with Anthropic's [sandbox package](https://github.com/anthropics/sandbox-runtime) on 2026-12-23, not with Claude Code itself. That it passes our lists on unchanged, and that its file tools refuse the second mount, was only read. [`tests/second_mount.rs`](tests/second_mount.rs) builds the same mounts.
- `--bare` cannot use a plan's sign-in, and `--safe-mode` probably turns Orchard's tools off, so the adapter uses `--restricted`.
- It opens parts of `~/.claude` to its commands again, such as skills. On Linux `/tmp/claude` can be read too. Nothing private belongs in either.
- On Linux its commands see the time in UTC, and an empty `/tmp`.
- **While a command runs, empty files stand in the worker's folder** on Linux, one for each forbidden name, such as `.bashrc`. Orchard writes them into `.git/info/exclude`, and a save passes over them. If `git add .` fails there after an update, add the new names to `FORBIDDEN`.
- If its commands fail at once in a first run, look at its temporary folder first.

## Only the gateway

`OnlyGateway` holds a run on an account that is paid by use to one server. Linux only. Its program gets a network of its own with one way out, the same as in the closed room below. Files, variables and processes stay as they are.

- **`try_out`** builds one, and a second network in it as a tool does. If that fails, no run starts on such an account. Ubuntu 24.04 needs [one more step by an administrator](../../docs/start-on-linux.md#one-sandbox-inside-another), and root is refused.
- **What stays open:** other programs on this computer, through a socket that is a file, such as Docker's or systemd's. Those of `systemd-resolved` and `nscd` are covered as they are at the start, but not after a restart of the service, and no other service that looks up names is.
- **Behind a proxy** (`Route::Proxy`) Orchard asks the proxy for the gateway by name, and the proxy decides where that leads. A proxy with a sign-in does not work yet.

## A closed room for an agent

`AgentRoom` builds the [room that a plugin asks for](../../contracts/runner/README.md#a-room-that-orchard-holds) and holds it with a guard. Linux only. So far no owner can use it, only Orchard's own tests. `sh scripts/try-linux-sandbox.sh` says whether a computer can build one. `try_out`, `start` and `end_room` are for the Host alone, and nothing here checks who asks.

- **It holds what the owner confirmed,** looked at again before each start, and a network with nothing but one way out: a small proxy in the Host's process that knows `CONNECT name:port` for the confirmed servers.
- **[What the project pins](#what-a-project-pins)** is in it, if the owner confirmed a room with that.
- **A server is on the internet, in the owner's own network or on this computer.** The owner confirms which. A name may change its address, but not its kind. Addresses such as 169.254.169.254 are never reached.
- **The Host's port leads only to the tools of this run,** and only for the session that calls one first.
- **The log names each connection,** its time and its size, and never its content.
- **A room cannot hold up the connections of another.** All rooms together use half of the files that the Host may open, and one at most a sixteenth of that and 100 connections. With a limit of 1,024 files some eight rooms are too many. `orchard serve` raises it to 8,192 where it may.
- **A program that left gives its place back** after about a minute, and after about seven if a server takes nothing. One that waits for its answer keeps its place. The server still gets the rest of an upload, as long as it takes something every 60 seconds. Otherwise it sees a connection that broke off, never a normal end.
- **A run gets one room at most,** and it ends with its guard. After a restart of the computer every room counts as ended.
- The kernel refuses an agent what it refuses a check, except namespaces and the limit for copies of memory, which Codex needs for its own sandbox.

What stays open:

- **A confirmed server can receive anything that the agent can read,** and Orchard does not look into the connection. A large provider has many names behind one address.
- Orchard knows only the networks that this computer is in. An address behind another router counts as on the internet.
- A folder from inside a closed one that is mounted elsewhere is not recognized. The owner confirms each path.
- An agent reaches more of the kernel than a check, through namespaces of its own.
- `/tmp` is memory without a limit, so a room can fill the computer's memory.
- If the guard is killed in its first milliseconds, half of bubblewrap can stay behind. The place then stays taken until somebody ends that process.
- Without `orchard serve --room-proxy` nothing connects on a computer that reaches the internet only through a proxy.

### What a project pins

`Pinned` finds it, in the project's settings for mise and in what rustup reads. An ordinary run can read every tool of the owner. What an agent in a room prints can end up on somebody else's server, so there:

- **One folder for each version is shown, and nothing around it:** no other version, no download and no settings of these tools. mise's own program is the one file beside them, because most projects start everything with `mise exec`.
- **Only the owner's pins count,** from the commit that the task began from or the newer one that came into it since. What the task changed is named in the brief. If that commit cannot be read, nothing is shown.
- **A version is shown only if its real folder lies directly in its tool's place in mise, in rustup's, or among the Pythons of `uv`.** That leaves out a toolchain that the owner linked in, Homebrew's programs, which need the libraries of others, and tools that `uv` installed, which need a Python from elsewhere. Folders of Conda are left out too, because caches and other environments lie in them.
- **`PATH` gets one folder of links,** in `programs` of the data folder, with a link for each program that can run. It exists for one run. Nothing with the name `bwrap` is ever in it, and a version that has one is left out: [the start of an agent's own sandbox](../../docs/decisions/008-runner-contract.md) would run it outside.
- **`rustfmt` starts without a home folder,** through a small script in the place of its link, and so does `cargo-fmt`, which starts it. It ends if it may not look for its settings there, and the plugin for Omnigent keeps that folder closed.
- **Nothing is started to find out what works.** A program counts if it is a file that can be executed and its first line, if any, names one that is there. Node, npm, Python, Rust and Go have names that must be among them. What is broken, or a component of Rust that the project asks for and that is missing, is named.
- **Rust is the folder of its toolchain for this computer** and not `rustup`, which would look for its settings in the owner's home folder.
- **Known settings inside a version are empty in there,** those of npm, pip, Conda, Git, Maven, Gradle and Go, because they can hold a sign-in to a private registry.
- **mise leaves the tools to `PATH`.** Without its own folders it would try to install all of them anew. So `MISE_ENABLE_TOOLS` names one that does not exist, which turns all others off.
- **At most 90 versions,** because the contract takes 100 paths. The rest is named, or counted if the list is long.

The brief says for each pin that is not there why, so that the agent knows whether an installation would help. It repeats only names that look like a tool and a version, because whoever wrote the project chose them.

[`pins.rs`](src/pins.rs) reads the files, also for ordinary runs. It follows mise 2026.12.15 in the order of the files, in several versions of one tool and in the lock file. A file or a form that it does not read, such as a link, `conf.d`, a template, an alias or `prefix:22`, is named, and never replaced by what a weaker file says. It does not look at `MISE_ENV`, and in folders further down it only sees that there are such files.

What stays open:

- The owner's own packages in a version, as from `npm install --global`, can be read, and so can a secret in a file with another name. The owner reads that before they confirm.
- **The folder is fixed at the start, and not what is in it.** What the owner installs into it during a run is there at once. Only what existed at the start can be empty in the room, so new settings can be read until the run ends.
- A program can still end because it needs something outside of its version.

## Checks

A check is code that an agent wrote, so it counts as hostile. It runs in `sandbox-exec` on macOS and in [bubblewrap](https://github.com/containers/bubblewrap) on Linux. **Without a sandbox no check runs.** `Sandbox::try_out` builds one first, and refuses with the reason and the next step.

| Promise | macOS | Linux |
|---|---|---|
| No network, or only one port of this computer | A rule | A network of its own, with only its own servers in it |
| Writes only in its own three folders | A rule | Everything else can only be read |
| No home folder, logins or private folder, not even names or sizes | A rule for each place | Only what is named exists: programs, a few files of `/etc` and the given folders |
| No open file that Orchard was started with | Closed | Closed |
| No effect on other programs, and no look into them | Signals only inside the sandbox | Process numbers of its own, no terminal, no more rights |
| No copy of its memory for others | Off, unless the owner switched them on | A limit of 1 byte. If the system's hard limit is 0, the program that collects crashes still starts. |
| Nothing left running | Searched and ended. See below. | The kernel ends all others with the first process |
| Nothing reaches the next check | New folders, no shared memory | The same |
| No lock on a file that Orchard cannot remove | No flags and access lists | Only an administrator could |

- **Each check starts from nothing,** with folders of its own and the prepared downloads copied in. So a Rust project is built anew each time.
- `Network::Loopback` is for tests of a server. On a Mac they also reach other local services, and other computers reach a check that listens on all addresses. On Linux a check can always use the servers it started itself.
- `Network::Port` opens one port of a Mac for ["Try it"](../../docs/decisions/015-try-it.md). On Linux `WayIn` does that: Orchard listens at `127.0.0.1` and `::1`, and hands each connection into the room. Nothing leads out, and nothing stays when the Host or the room ends.
- Give a command pipes for its output, or Node ends at once. Programs that need `/dev/shm`, such as Python's multiprocessing, do not work.
- **What is left on macOS:** a check can end the process that watches it. It then has no result, but what it detached can go on until the computer restarts, without the internet and with only its own folders to write to. With `Network::Loopback` it still reaches local servers. `stop` says that it is not confirmed.
- If nobody can say that nothing is left, the leash ends with code 76 and there is no result. After a restart, call `Attempt::left`, then `stop` and `remove` on each, before any check starts.

### Linux

Orchard takes `/usr/bin/bwrap`, or the first one from its `PATH` that works, and says at its start which. It skips one in Orchard's folders, in a git repository or where anyone may write. It never runs a command as administrator itself.

| It cannot run because | Next step |
|---|---|
| Bubblewrap is missing | `sudo apt install bubblewrap` or `sudo dnf install bubblewrap` |
| AppArmor forbids it, as on Ubuntu 24.04 | [Three commands](../../docs/start-on-linux.md#1-install-what-is-missing). There is no clean way without an administrator. |
| AppArmor forbids a second sandbox inside the first | [One sandbox inside another](../../docs/start-on-linux.md#one-sandbox-inside-another), only for an account that is paid by use and a closed room |
| User namespaces are switched off | `echo user.max_user_namespaces=10000 \| sudo tee /etc/sysctl.d/60-orchard.conf && sudo sysctl --system`, or the same with `kernel.unprivileged_userns_clone=1`. Orchard says which. |
| A container forbids it | Whoever starts the container has to allow user namespaces. Podman does by default, Docker does not. |

**Try a computer first.** `sh scripts/try-linux-sandbox.sh` attacks the same room and says what was kept. It changes nothing, needs no administrator, and what it prints names no person and no folder.

**In a container without a process list of its own,** as Podman and Docker start one, a check can read the names and command lines of all programs there, with any password in them. Orchard says so at its start and in every result. `--security-opt unmask=ALL`, and with SELinux also `--security-opt label=disable`, close this, but the container itself is then kept apart less strictly. A folder that Podman mounts from the computer around cannot be shown to a check without `label=disable`.

A check finds programs in `/usr`, and the owner's Rust, mise, uv, npm, pnpm and Homebrew. Not `nvm`, `~/.local/bin`, `/opt`, `/snap` or Nix. It runs only on Intel and ARM processors with 64 bits, because the filter for system calls knows no others.

### Prepared downloads

`uv` cannot use a cache it may not write to. The owner prepares a small one per project, once, with the network, from code they approved. `CheckRoom::use_prepared` copies it into each check. A check that needs something new fails until the owner prepares again.

```sh
UV_CACHE_DIR=<prepared>/uv uv run --python 3.13.12 --locked scripts/check-contracts.py
```

pnpm needs more than `--offline`: a temporary folder for its locks, the path of the store, `--frozen-store`, and its earlier answers about the age of releases. [`offline.mjs`](../../web/scripts/offline.mjs) does this for the page.

### Orchard's own checks

[First tasks](../../docs/first-tasks/README.md) names the checks that Orchard's own project gets. Passing outside the sandbox proves nothing about the inside. So after a change to the sandbox, the tests or that list, commit it and run:

```sh
mise exec -- cargo test -p orchard-runner --test self_check as_the_host -- --ignored --nocapture
```

`as_a_worker` runs them in the sandbox that Codex gives a worker, without a model. If the Host changes how it runs a check, change [`tests/self_check.rs`](tests/self_check.rs) too.

## Tests

`cargo test -p orchard-runner` needs Git and Node, on Linux also bubblewrap, `jq`, `ps` and `python3`, and no network or agent tool. [Samples](tests/samples/README.md) of tool output say whether they were recorded or written from documentation. `tests/real.rs`, `tests/self_check.rs` and one test in `tests/programs.rs` run only by hand. `tests/long_answers.rs` starts the real Codex where it is installed, with a server of its own in place of the model.

Each package has a permissive license (MIT or Apache-2.0). `close_fds`, `rustix` and `signal-hook` do what the standard library cannot do without unsafe code.
