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
- `LeftOut` names what a save does not hold: ignored files, folders with their own `.git` anywhere above a file, submodules with files in them, files over 50 MB, unreadable files, and names this disk cannot tell apart. Show it. `clean` moves a folder with anything but ignored files left out to a place you name, deletes nothing, and says so again when repeated. Give each run its own place.
- Accepting adds one pack of objects through a new git folder of Orchard's own, so no setting of the owner's repository can start a program. Only the last step, the branch itself, reads that repository's settings, with every hook off.
- `Project::changes` shows at most 500 files and leaves out long patches. A file over 2 MB counts as binary.
- `.gitattributes` has no effect. LFS files stay pointers, and line endings stay as they are stored.

## Processes

`Waiting::start` starts a guard as the leader of a new process group. Record `Waiting::recorded`, then call `go`. The guard starts nothing without it. When the Host dies, the guard stops the whole group. When the agent ends, the guard first stops what it left running, so a group never outlasts its guard. After a restart, `stop_recorded` stops a group only if its guard still has the recorded start time, and the processes named in `known`, which an earlier stop returned.

`confirmed` means that nothing of the group is left, nor any process seen below it that moved to a group of its own. The second part is a best effort, checked every two seconds and at the stop. A process that detaches itself in between is not found.

The `orchard` program needs two subcommands: `guard` calls `orchard_runner::guard::main`, and `stand-in` calls `orchard_runner::stand_in::main`. The [scripts](scripts) for the stand-in cover finish, ask, crash and hang.

## What each tool's sandbox stops

Checked on 2026-12-21 on macOS 27.2. **Tested** means that we ran it. **Read** means that only the documentation says so.

| | Codex 0.179.0 | Antigravity 1.6.1 | Claude Code 2.1.354 |
|---|---|---|---|
| Model run for this check | Yes, one | Yes | None, on purpose |
| Command: write outside the folder | Tested: stopped | Tested: stopped | Read: stopped |
| Command: read the home folder and logins | Tested: stopped | Tested: stopped | Read: stopped by a rule for the whole home folder |
| Command: read Orchard's token | Tested: stopped | Tested: stopped | Read: stopped |
| Command: network, also on this Mac | Tested: stopped | Tested: stopped | Read: stopped |
| Command: `/tmp` | Tested: stopped | Tested: **open** for reading and writing | Read: **open**. Its own commands need it. |
| Command: control other apps by AppleScript | Tested: stopped | **Not known.** `osascript` itself runs. | Read: stopped |
| Command: write to the folder's own `.git` | Tested: stopped | Not tested | Read: partly stopped |
| File tools outside the folder | Read: the same sandbox | Tested: refused, and the run ends | Read: refused |
| Approval prompts that hang | Tested: none | Tested: refused instead | Read: refused instead |
| Only Orchard's MCP server | Tested: ours works, and the agent used no other. Read: the owner's config is not loaded. | Tested, with a condition below | Read |
| Subagents off | Read | **Cannot be turned off** | Read |

The Codex rows were tested with `codex sandbox` and the exact profile from this adapter, which runs a command without a model, and most of them again in the model run.

**What stays reachable anyway**

- Every tool sends what it reads to its provider. That is how it works.
- The tool itself runs as the owner, outside its own sandbox, with its own sign-in. So does `orchard mcp`. The sandbox covers what the agent asks the tool to do.
- Anthropic says that its Bash sandbox ["isn't a security boundary"](https://code.claude.com/docs/en/sandboxing).
- **Codex** still reads the owner's `~/.codex/AGENTS.md`. `codex debug prompt-input` shows it, and we found no switch for one run.
- **Antigravity** still has web search, image generation and subagents, and still reads the owner's personal rules and skills. It keeps each conversation under `~/.gemini`.
- **Claude Code** always applies settings that an organization manages. The adapter turns off loading of all `CLAUDE.md` files, because Claude Code reads them outside its sandbox and follows links and imports there. A sentence in the system prompt asks it to read the project's instructions with its own file tool instead.

So the Host should keep treating all three as able to use the owner's logins. Keep Orchard's folders out of `/tmp`, which one of these sandboxes leaves open. Every path in an `Assignment` or a `CheckRoom` must be a real one, because a sandbox does not match a link.

### Programs for the commands

`Toolbox::new` finds what this computer has, and `Toolbox::for_project` puts the versions that the project pins for mise in front. Give its path, variables and folders to every `Assignment` and `CheckRoom`. The first real run showed why. We found each cause on 2026-12-22 with `codex sandbox --log-denials` and the profile of the adapter:

| What failed | Cause | Now |
|---|---|---|
| Homebrew's `node`, `npm`, `uv` | `/opt/homebrew` could not be read at all | Its programs can be read. Its `etc` and `var` cannot, because they can hold settings and data of the owner's servers. |
| Every `node`, also from mise, except `node --version` | OpenSSL ends the program if its settings exist and cannot be read. They are `/System/Library/OpenSSL/openssl.cnf` for mise's Node and `/opt/homebrew/etc/openssl@3/openssl.cnf` for Homebrew's. | `OPENSSL_CONF=/dev/null` |
| `git`, `cc` and `python3` took seconds and printed errors | The ones in `/usr/bin` only look up the real ones, with a cache in the owner's temporary folder. `TMPDIR` does not move it. | The real ones come right before `/usr/bin` on the path. `SDKROOT` saves `cc` and Rust the same search. |
| `git` warned about `~/.config/git/ignore` | The owner's list cannot be read | A setting in the worker's copy |

The project's pins are read as text from `mise.toml`, `.mise.toml`, `.config/mise.toml` and `.tool-versions`. mise itself does not run, because its settings can hold commands. A pin counts only if it leads to a version in the owner's own folder of mise. A project can never add a folder of its own, because the agent tool looks for programs on the same path outside its sandbox.

`try_programs` starts programs inside the worker's sandbox without a model. Only Codex offers a command for that. For the others it uses the sandbox for checks and says so. They start in an empty repository, so nothing that the project or a worker wrote can run there. A version that the project pins in `rust-toolchain.toml` is therefore not tried.

All three refuse a private folder that overlaps with what a worker may reach. They also refuse a project whose instruction files are links to a folder or out of it.

Codex and Antigravity both first ask an MCP server for `server/discover`. Orchard's bridge must answer an unknown method with an error. When our test server ended instead, the agent carried on without Orchard's tools and still finished, so the Host cannot take a finished run as proof that the bridge worked.

### Codex

Sources: [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode), [permissions](https://learn.chatgpt.com/docs/permissions), [configuration](https://learn.chatgpt.com/docs/config-file/config-reference), `codex exec --help`.

- `--ignore-user-config` leaves out the owner's config with its MCP servers. Sign-in still works.
- The permission profile starts from nothing readable. Commands get system tools, the folder, the temporary folder and `readable`.
- Codex starts its own program again inside the sandbox to read and change files, so the profile makes that one file readable. Without it, no run starts.
- `--strict-config` and `--disable` fail on a name that Codex does not know, so an update cannot silently drop a limit.

### Antigravity

Sources: [headless mode](https://antigravity.google/docs/cli/headless/), [sandbox](https://antigravity.google/docs/sandbox/), [permissions](https://antigravity.google/docs/permissions/), [MCP](https://antigravity.google/docs/mcp/), [customizations](https://antigravity.google/docs/customization-discovery/), [FAQ](https://antigravity.google/docs/faq/), `agy --help`.

- **It runs a project's own hooks and MCP servers without asking, outside its sandbox.** Tested with a planted `.agents/hooks.json` and `mcp_config.json`. The adapter refuses a project that has them, and the settings stop the worker from adding them, in any spelling the disk takes for the same name.
- It has no way to turn off the owner's own MCP servers, plugins and hooks for one run. The adapter reports itself as unavailable while there are any, and looks again right before a start. It does the same for rules in the owner's settings that allow something, because nothing says whether they still count, and for a proxy or another way to pay.
- It has no flag for MCP servers. The adapter passes a private folder with `--add-dir` that holds only the server's entry.
- By default it offers MCP tools by name only and keeps how to call them in a file under `~/.gemini`. The adapter asks for full tools, which needs their names in `McpCommand::tools`.
- An action that needs permission ends the run at once. The tool still reports `SUCCESS`. The reader turns any denied action into a failure, also when the agent said something before.
- `useG1Credits` is off, so it does not spend credits when the plan's quota is used up.

### Claude Code

Sources: [headless mode](https://code.claude.com/docs/en/headless), [flags](https://code.claude.com/docs/en/cli-reference), [settings](https://code.claude.com/docs/en/settings-reference), [sandbox reference](https://code.claude.com/docs/en/sandbox-reference), [what runs before you trust a folder](https://code.claude.com/docs/en/permissions#what-runs-before-you-trust-a-folder), [message types](https://code.claude.com/docs/en/agent-sdk/typescript), `claude --help`.

- `--restricted` leaves out user, project and local settings, and with them their hooks. `--strict-mcp-config` leaves only Orchard's server.
- `--bare` would be simpler but cannot use a plan's sign-in. `--safe-mode` keeps the sign-in, but its [documentation](https://code.claude.com/docs/en/debug-your-config#test-against-a-clean-configuration) lists MCP servers among what it turns off, so Orchard's tools would probably be gone.
- Each of Orchard's tools is allowed by its name.
- The sandbox must start (`failIfUnavailable`), and no command may leave it (`allowUnsandboxedCommands`).
- The first run Drew starts is also the first test of all this. The log says so if another MCP server was loaded or Orchard's was not reached.

## Checks

`CheckRoom::wrap` runs a project's checks with `sandbox-exec`. Tested: no network, no writes outside its own three folders, no reads of the home folder, temporary folders or Orchard's private folder, not even names or sizes, no terminals, no shared memory, no signals to other programs, no notifications and no control of other apps. Tested to work: cargo with packages downloaded before, `node --test`, and the [run-checks](../../extensions/run-checks/main.mjs) extension with everything it starts and stops. `npm ci` from its cache worked by hand.

- Give the command pipes for its output. Node ends at once if its output goes to a file that the sandbox closes.
- Pass `CheckRoom::output` again to keep build output between checks of one phase. A worker's code can change what is there, so do not share it further.
- `loopback` opens this Mac's own network, which tests of a server need. Those tests could then also reach other local services. macOS does not tell a server for this Mac only from one for the whole network, so other computers can reach a check that listens on all addresses.
- Multiprocessing in Python and other programs that need shared memory do not work. Nothing in this repository needs it.
- Without `sandbox-exec`, as on Linux, `wrap` refuses unless the owner allowed checks with their full rights.

### Prepared downloads

`uv` cannot use a cache it may not write to. The owner prepares a small one per project, once, with the network, from code they approved:

```sh
UV_CACHE_DIR=<prepared>/uv uv run --python 3.13.12 --locked scripts/check-contracts.py
```

`CheckRoom::use_prepared` copies it into the output folder of a phase. For this repository that is 5 MB. A check that needs something new fails until the owner prepares again.

### Orchard's own check

Tried on 2026-12-22 on a clean copy of this branch, through run-checks, with prepared downloads and `loopback`. The repository check, both `uv` scripts, formatting, clippy and the build work. So do the tests of every other crate and of the runner's git and adapters. These cannot pass inside the sandbox:

- `tests/sandbox.rs`, because macOS does not let a sandboxed program start another sandbox.
- `tests/programs.rs`, for the same reason.
- `tests/process.rs`, because `ps` needs rights that a sandboxed program cannot get. Its leftovers also make run-checks give no result.

So `scripts/check.mjs` as a whole cannot pass there yet. The owner has to decide where those three run.

## Packages

| Package | Why | License |
|---|---|---|
| `rustix` | Signals to a group, waiting on two pipes and opening files without following links, all without unsafe code here | Apache-2.0 or MIT |
| `signal-hook` | Lets the guard outlive the signal it sends to its own group | Apache-2.0 or MIT |
| `serde`, `serde_json` | The tools' output and settings | Apache-2.0 or MIT |
| `tempfile`, tests only | Temporary folders | Apache-2.0 or MIT |

They bring in `bitflags`, `errno`, `itoa`, `libc`, `memchr`, `proc-macro2`, `quote`, `serde_core`, `serde_derive`, `signal-hook-registry`, `syn`, `unicode-ident` and `zmij`. All are under MIT, Apache-2.0, Unlicense or Unicode-3.0, and each except `unicode-ident`'s data can be used under MIT.

## Tests

`cargo test -p orchard-runner` needs Git and Node, and no network or agent tool. [Samples](tests/samples/README.md) of tool output say whether they were recorded or written from documentation. [`tests/real.rs`](tests/real.rs) starts a real tool and [`tests/self_check.rs`](tests/self_check.rs) runs a project's checks in the sandbox. Both only run by hand. So does the one test in [`tests/programs.rs`](tests/programs.rs) that needs Codex, which asks no model.
