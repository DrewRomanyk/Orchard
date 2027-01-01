# Contributing

Read Orchard, use it, fork it and change it as you like: the [licence](LICENSE) allows it.

<!-- To open up later, change the next line, and the one in README.md that says the same. -->
**Issues, comments and pull requests are closed for now.** Only the owner and their agents write here. The agents read what stands there, so text from strangers is a risk that we do not take yet.

Report a weakness [privately](SECURITY.md).

A number such as `old-593` in a document or a commit message is an issue or a pull request of an earlier repository, which is not public.

## Run the checks

[Build Orchard](README.md#build) first. On Linux, [install what is missing](docs/start-on-linux.md#1-install-what-is-missing) before. Some tests start sandboxes and open local ports, so run them outside of another sandbox. They need no account.

| When | Command |
|---|---|
| While you work: types and the nearest tests | `mise exec -- node scripts/near.mjs` |
| What your change needs, compared with `main` at GitHub | `mise exec -- node scripts/check.mjs --changed` |
| Everything but the browser tests | `mise exec -- ./scripts/check` |
| One journey, such as `seven-steps` | `mise exec -- cargo test --locked --test seven-steps` |
| Documents and their links | `mise exec -- node scripts/check-repo.mjs` |

- `--browser` adds the browser tests, and `--list` only says what would run. The whole takes long and wants many processors and 25 GB of free disk.
- `mise exec -- pnpm --dir web dev:mock` opens the page on made-up data, without the Host.
- `sh scripts/try-linux-sandbox.sh` says whether a Linux computer can build the sandbox. It changes nothing.

## Find your way

| Folder | What it does |
|---|---|
| [core](crates/core/src/lib.rs) | The rules, without storage or network |
| [store](crates/store/src/lib.rs) | The data, in SQLite |
| [runner](crates/runner/README.md) | Git, processes, sandboxes and the agent tools |
| [packs](crates/packs/src/lib.rs) | Loads workflows, skills, artifact types and extensions |
| [host](crates/host/src/lib.rs) | Joins them. Only here is anything allowed or refused. |
| [web](web/AGENTS.md) | The page |
| [journeys](journeys/README.md) | Tests of whole user goals |
| [contracts](contracts) | The formats for whoever extends Orchard |

Read [who owns what](docs/decisions/001-boundaries.md) and [what may start an agent](docs/decisions/003-dispatch.md) before you change either. [AGENTS.md](AGENTS.md) has the rules that agents work by here. A few of them are about the owner's own computers and mean nothing elsewhere. [Language servers](docs/language-servers.md) help an agent find its way in the code.
