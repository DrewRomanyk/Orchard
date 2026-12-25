# Orchard

An early local experiment in design-led engineering. One approval should survive retries, client changes and agent handoffs.

You describe an outcome and approve a design. The coding agents you connect do the work in phases, each in its own copy of your repository. You answer their questions, read the result with its checks, and accept it. Orchard then adds a branch to your repository. It sends that to GitHub as a pull request only when you tap for it, and it never merges.

An agent can run on a plan or pay by use. Plans work, and so do Claude Code and Codex on an account that is paid by use, also [through a company gateway](docs/pay-by-use.md). If your own setup sends Claude Code or Codex through a gateway, Orchard says so and starts nothing on the plan.

## Try it

**macOS is what we use.** We tried it on macOS 27 with Apple silicon and Chrome. On Linux its tests pass, and a scripted task went from a fresh Ubuntu 24.04 to an accepted result, but nobody has worked with it there yet. **For Linux, or a machine that you reach by SSH, follow [Start on Linux](docs/start-on-linux.md)**, which comes back here for the build.

You need

- git, which comes with Apple's command line tools: `xcode-select --install`
- [mise](https://mise.jdx.dev), for example with `brew install mise`. It installs the exact versions of Rust, Node, pnpm and uv from [mise.toml](mise.toml), beside any others you have. Read that file first. Homebrew's mise has to be 2026.12.2 or newer: an older one [cannot check where pnpm comes from](https://github.com/jdx/mise/issues/16409) and refuses to install it.
- Chrome, or another browser that opens `orchard.localhost` by itself. We did not try Safari.

### Build

Get everything and build it, from this folder. The first time downloads packages and takes a while.

```sh
mise install
mise exec -- pnpm --dir web install --frozen-lockfile
mise exec -- pnpm --dir web build
mise exec -- cargo build --release --locked -p orchard-host
```

Then look at the demo. It needs no account and leaves nothing behind:

```sh
mise exec -- target/release/orchard serve --demo
```

Open the link it prints. The link works once. A made-up project fills with work in every state within seconds, and all of it can be clicked through. Scripts play the agents, and no model is asked. Ctrl-C ends it.

## Use it on a project of yours

1. **Start it without `--demo`:** `mise exec -- target/release/orchard serve`. Keep this folder, because the program reads its packs and its extension for checks from here. You can move it, but only as a whole. Orchard keeps its data in `~/Library/Application Support/Orchard`, on Linux in `~/.local/share/orchard`, and `--data` picks another folder.
2. **Look at Accounts,** under Settings. Orchard asks each agent tool it finds whether it is signed in. That uses no model. It also shows what is left of the limits of Codex and Antigravity and when it read that, and the same stands beside Start. Claude Code does not say it while no run asks. Codex starts for a moment for each reading and then touches its own caches and logs in `~/.codex`. What you start yourself needs no budget. Only what shall start by itself does.
3. **Add the project:** its folder, the branch that work starts from, and your check commands. The branch needs at least one commit. Try each command in the project's settings before you rely on it. If the folder belongs to a repository somewhere else, as with `git worktree`, Orchard names that one and asks again.
4. **Write a task, approve its design and start the first phase.** A new design is a form with hints such as "What may change". Put your own words in their place before you approve it, because the agents work by it. Beside the approval the page names the parts that still have the hints. Nothing starts before you tap, unless you approved beforehand that a phase starts by itself, or allow that to a project's Lead for a question.
5. **Accept the result.** The branch `orchard/<task>-<phase>` is then in your repository. Nothing else there changes: not your files, your branches or your settings.

### Like an app

Chrome offers to install the page at the right end of the address bar. Orchard then has an icon and a window of its own, without tabs, and the icon counts what needs you. Orchard itself still has to run. To be rid of the app, choose Uninstall in its window's menu.

Turn on notifications in Settings if you want to hear of new things that need you while you do something else. They come only as long as a window or tab with Orchard is open, signed in and connected. A sign-in lasts 12 hours, or until Orchard starts again. A last notification then asks you to sign in. It also ends when you quit the browser. If the test there does not show up, your computer holds them back: on a Mac, look for Chrome and Orchard under Notifications in System Settings.

It works the same if you reach Orchard [through SSH](docs/start-on-linux.md#4-open-it-on-your-laptop). Each port is an app of its own.

A check runs in a fresh copy of the exact commit, without a network and without your files. Everything it needs has to be installed or [prepared](docs/prepare-downloads.md) before. Each check builds from nothing, so nothing that one leaves behind can reach the next.

### What to expect from each account

| Account | Who pays | What we know |
|---|---|---|
| Codex | Your ChatGPT plan | Worked in real runs. Commands run in its sandbox, without a network. |
| Antigravity | Your Google plan | Worked in real runs. Commands can read and write `/tmp`. |
| Claude Code | Your Claude plan | **Never run through Orchard so far.** Built from its documentation. It starts when you tap, or by itself where you approved exactly that beforehand. |
| [One that you add](docs/pay-by-use.md) for Claude Code or Codex | By use, at a gateway or at the maker of the tool | Real tools worked against a stand-in gateway on Linux. No real gateway was tried yet. |

Every tool sends what it reads to its provider, and runs with your own sign-in, or with a token of the account that you added. The [runner's notes](crates/runner/README.md#what-each-tools-sandbox-stops) say what each sandbox stops and which of that we tested. Use projects whose code you trust.

### Not built yet

- Windows, and use from a phone. Another computer reaches Orchard only [through SSH](docs/start-on-linux.md#4-open-it-on-your-laptop).
- An installer, and updates by itself. A newer Orchard brings older data up to date when it starts, but an older one refuses newer data.
- Comments and checks from GitHub, and deploys. Sending an accepted result there as a pull request [works](docs/decisions/014-publishing.md). Orchard opened some of its own that way.
- More than one person. Counting what an account costs that is paid by use
- Starting a next worker by itself after a usage limit or a failure

## Work on Orchard

```sh
mise exec -- ./scripts/check
```

With `--changed` it runs only what your change needs. [When to run what](docs/first-tasks/README.md#when-to-run-what) says when that is enough. Without it, this runs the locked contract tests, the skill package check, Rust formatting, lint and tests, and the page's types, unit tests and build. It uses temporary folders, no account and no network once the packages are there. Some tests start sandboxes, so it does not run inside another one. The whole of it ran on macOS and on Linux. The [journey index](journeys/README.md) lists individual commands, and [first tasks](docs/first-tasks/README.md) has the checks for building Orchard in Orchard.

[Language servers](docs/language-servers.md) help an agent find its way in the code. They are optional.

See the [glossary](docs/glossary.md) for how work, people and execution fit together.

## Current scope

- The [Host](crates/host/src/lib.rs) of the [MVP](docs/proposals/mvp/README.md) joins the store, git, agent processes, checks, packs and the web client. All [seven steps](journeys/seven-steps.rs) work with stand-in agents. [Two](docs/reviews/first-real-run.md) [real runs](docs/reviews/second-real-run.md) used Codex and Antigravity.
- The [store](crates/store/src/lib.rs) keeps one worker per phase, ordered saves, actions that are never sent twice, and comments held until you send them. The first part of it is [slice 1](docs/proposals/initiative-c/slice-1.md).
- The [core](crates/core/src/lib.rs) decides which account may start work and why. It can also order stacked pull requests, which the program does not use yet.
- [Fourteen engineering skills](packs/engineering/skills) with [isolated Codex acceptance](packs/engineering/reviews/initiative-a/acceptance.md). Build a local ZIP with `mise exec -- uv run --no-project scripts/pack-engineering.py`. No automatic install.
- [Packs](contracts/pack/README.md) that hand out skills and workflows, and [extensions](contracts/extension/README.md) that report what they see. The [engineering](packs/engineering/pack.json) and [Orchard](packs/orchard/pack.json) packs and [two extensions](extensions/README.md) are for building Orchard itself. The Host hands their skills to workers and runs a project's checks through `run-checks`.
- A [bundle](contracts/bundle/README.md) attaches private packs from outside this repository. The rest of [private extensions](docs/decisions/010-private-extensions.md), such as links to your own tools, is a proposal with a [table to compare it with your needs](contracts/bundle/needs.md).
- [Plugins that start agents](contracts/runner/README.md) can be attached with `orchard serve --runner <folder>`, and you confirm each of their accounts once. Each start through one needs your own tap. The first is [for T3 Code](runners/t3-code/README.md).
- [Contributor guide](AGENTS.md) and five design decisions covering [boundaries](docs/decisions/001-boundaries.md), [task context](docs/decisions/002-artifacts.md), [execution](docs/decisions/003-dispatch.md), [access to the Host](docs/decisions/004-host-access.md) and [the order of things](docs/decisions/005-join.md).

Hosted storage is planned. The store assumes a trusted caller, which is the Host. It does not authenticate users.

See the [first council findings](packs/engineering/reviews/initiative-a/README.md), [feedback loop](packs/engineering/workflows/retrospective.md) and [model experiments](docs/model-experiments.md). The workflows are manual proposals.

## Review order

1. **Engineering pack · complete for Codex trials.** See the [review and distribution record](packs/engineering/reviews/initiative-a/README.md).
2. **Repository quality · local repairs verified.** [Council results](docs/reviews/initiative-b.md) and [remaining installation checks](docs/repository-quality.md#remaining-verification).
3. **Architecture and experience · design accepted, [MVP](docs/proposals/mvp/README.md) built locally.** See the [Initiative C proposal](docs/proposals/initiative-c/README.md), its [walkthrough](docs/proposals/initiative-c/design.html) and [council record](docs/reviews/initiative-c.md). Background: [phase inbox](docs/phase-inbox.md), [help contract](contracts/request-help/README.md) and [execution profiles](docs/execution-profiles.md). Review these before implementing live integrations.
