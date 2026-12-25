# Omnigent as a runner

**A trial, and it starts no agent yet.** This version shows its account and its closed room, and refuses everything else. Later it runs one Codex for each run in the shared Omnigent of a team. It speaks the [runner contract](../../contracts/runner/README.md).

It is Node 22.13 or newer without packages, like the [plugin for T3 Code](../t3-code/README.md). Orchard uses it only if you attach it.

## What it needs

- Linux with bubblewrap, and `/usr/bin/tmux`, which Omnigent starts Codex in. On a Mac it says that it cannot work there.
- Omnigent 0.27.0 in a Python environment of its own, for example from `uv tool install omnigent==0.27.0`. It takes no other version, because Omnigent changes its answers between them.
- Codex from OpenAI's own installer, signed in with ChatGPT. An API key is refused, because it bills somebody else.
- A shared Omnigent that asks everybody to sign in.

All of it has to be in Orchard's `PATH`. What is missing stands on the Accounts page, one thing at a time.

## What it does now

| Call | In Omnigent |
|---|---|
| `describe` | Asks the shared server who Orchard is there, and looks how long Codex's sign-in lasts |
| `room` | Names what the closed room of a run holds |
| `prepare`, `go` | Refuses |
| `look`, `stop` | Says that it sees nothing, and `unknown`. A newer version could have started that run. |

- **An account is one person in one place.** Its ID comes from the server, your name there, and the person and ChatGPT account in Codex. If one of them changes, it is a new account that you confirm again.
- **The room** holds Omnigent, its Python, Codex's own folder and the file with Codex's sign-in, all only to read. It reaches two servers: the shared Omnigent and `chatgpt.com`.
- **Codex's sign-in is never renewed in a room.** Codex could not keep the new one there, and yours would be used up ([decision 008](../../docs/decisions/008-runner-contract.md)). So the server that renews it is out of reach, and an account is ready only if the sign-in lasts at least six more hours. If it does not, the page says so.
- **Omnigent's own limits for a pause are off,** because after an hour it would end Codex while it waits for you.

## What it does not protect against

- **Codex's sign-in in the room.** The agent and whoever runs the shared server can read the whole file, also the part that renews it.
- **Your access to the shared Omnigent.** Omnigent's host needs one in the room, so the agent can act there as you, with everything that you may do: read your sessions, and start programs on every computer that you connected to it. If you are an admin there, it is one too. What goes in is an access for an hour, never the sign-in that lasts. The plugin renews it during a run. It cannot be ended by itself, so it can still work for up to an hour after the run. **Best give Orchard an account of its own there,** without admin rights and without other computers.
- **Whoever runs the shared server.** They can read the whole history of a run, with commands and what they print, and can start programs in the room. It stays there after the run.
- **What a token says of itself.** The plugin reads from Codex's sign-in whose it is, and cannot check it. That only tells accounts apart.

## Sign in

`<folder>` is the plugin's own folder. The Accounts page shows the whole command.

```sh
ORCHARD_PLUGIN_DATA=<folder> node --disable-warning=ExperimentalWarning runners/omnigent/sign-in.mjs
```

It asks for the address, which has to begin with `https://` unless the server is on this computer. Then it asks for your name and password there, or shows a page to open in the browser and the code that the page has to show. The password is neither shown nor kept.

What it keeps lets Orchard in as you for 30 days, if the server has no other limit. It lies in the plugin's folder, closed to others, and never goes into a room.

**To take it back,** write `out` behind the same command. That ends it at the server, and then deletes the file. If the server does not answer, the file stays, so that you can try again. Signing in once more does not end the older one, so sign out first.

If the last steps of signing in fail, the plugin ends the new sign-in at the server and says so if that did not work. If the program is killed in between, the server can keep one for up to 30 days that nobody uses. With Omnigent's own accounts, a new password there ends it.

## Tests

```sh
mise exec -- uv run --python 3.13.12 --with jsonschema runners/omnigent/trial/accounts.py
```

The server, Omnigent, Codex and both sign-ins are made up in there. The full check runs it, and so does `--changed` after a change here. On a Mac only the sign-in is tried, and that `describe` says why it cannot work. The same holds for a Linux without `/usr/bin/tmux`, and the output says so.

By hand, the sign-in with a name and password, the sign-out and `describe` were tried once with a real Omnigent 0.27.0 on this computer, with a made-up person and no network. The way through a browser page was only tried with the made-up server.

Once, a real Orchard read the plugin too, with everything else made up: the yes to it, the sign-in with the command from the page, and the room as the owner sees it. It then refused the account, because this version starts nothing.

`text.mjs` and a part of `lasting.mjs` are copies from the plugin for T3 Code. You agree to the files of one folder, so a plugin cannot take them from another. The full check fails if they differ.
