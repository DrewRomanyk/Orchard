# Start on Linux

The shortest way that worked, from a new machine without a screen to the page in the browser of your laptop. Tried on 2026-12-23 on a fresh Ubuntu 24.04 server with an ARM processor, 4 processors and 4 GB of memory. The work there was done by a script and not by a real agent. We did not try an Intel or AMD processor.

You need a normal user who may use `sudo`, and `ssh` from the laptop to the machine.

## 1. Install what is missing

A compiler, git, `jq`, which Antigravity needs, `socat`, without which Claude Code's own sandbox does not start, and the sandbox that checks run in. Ubuntu lets nobody build such a sandbox until an administrator allows it for this one program, which the last two commands do.

```sh
sudo apt update
sudo apt install -y build-essential curl git jq socat bubblewrap apparmor-profiles
sudo install -m 644 /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/
sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict
```

Checks need no more than that. An account that you pay by use, and a plugin that asks for a closed room, need [one more step on Ubuntu](#one-sandbox-inside-another).

Then [mise](https://mise.jdx.dev/installing-mise.html), which brings the right versions of everything else:

```sh
curl -fsS https://mise.run | sh
export PATH="$HOME/.local/bin:$PATH"
```

A new login finds `mise` without the second line. If you'd rather not run a script from the network, mise also has [signed packages](https://mise.jdx.dev/installing-mise.html#apt).

### One sandbox inside another

**Only for an account that you pay by use, or a plugin with a closed room.** Orchard keeps the whole tool in a sandbox then, and the tool builds its own inside of it for its commands. Ubuntu's profile allows the first and refuses the second, with `No permissions to create new namespace`. Nothing starts then, and Orchard says why. These lines allow it, once, after the ones above:

```sh
for name in bwrap-userns-restrict unpriv_bwrap; do
  echo 'allow px /usr/bin/bwrap -> bwrap,' | sudo tee -a "/etc/apparmor.d/local/$name"
done
sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict
```

**This opens something, for every program and user of the machine.** Ubuntu keeps ordinary programs away from parts of the kernel that only an administrator uses, because attackers often found holes there. With these lines a program can still get there on purpose: it starts bubblewrap and puts itself in the place of `/usr/bin/bwrap` in that sandbox. We tried it, and it reached the kernel's firewall for a network of its own. That alone does not make it an administrator of the machine. Programs that do not know this way, such as `unshare`, are refused as before. So do this on a machine that only you use, and leave it if you do not need such an account.

To take it back, remove that line from both files and run the last command again. Do not switch the protection off for the whole machine instead.

Tried on 2026-12-24 on Ubuntu 24.04.5 with an ARM processor, its own kernel 6.8 and bubblewrap 0.9.0, also after a restart, with test programs and not with a real tool.

## 2. Get Orchard and build it

Clone it to where it can stay, because the program reads its page and packs from there:

```sh
git clone --branch next <address of this repository> ~/orchard
cd ~/orchard
```

`--branch next` is where the current Orchard is. The branch `main` is still an old state, without this guide. Once `main` has caught up, this addition goes away.

If the repository asks for a sign-in, a new machine has none yet: add an [SSH key](https://docs.github.com/en/authentication/connecting-to-github-with-ssh) to your GitHub account, or use `gh auth login` from the package `gh`.

Build it with the [four commands in the README](../README.md#build).

## 3. Start it

```sh
mise exec -- target/release/orchard serve
```

It should say "Checks run in a sandbox made by /usr/bin/bwrap". If not, it says what to do. Leave this terminal open: Orchard ends with it, until you [make it a service](#6-keep-it-running). Add `--demo` for a look at a made-up project, without an account.

## 4. Open it on your laptop

Orchard answers only on the machine itself. In a second terminal **on the laptop**, make its port reachable there, and leave that open too. It opens on the laptop only, for nobody else in the network:

```sh
ssh -N -L 4777:127.0.0.1:4777 <user>@<machine>
```

Then open the link that Orchard printed in Chrome on the laptop. It works once, for 10 minutes. Enter in Orchard's terminal prints a new one.

- **Both numbers have to be the same.** Orchard answers only at the address it prints. If the laptop already uses 4777, start Orchard with `--port 4801`, for example, and forward `4801:127.0.0.1:4801`.
- `channel … open failed: administratively prohibited` means that the machine's administrator does not allow forwards.

## 5. Your first task

Go on with [your own project](../README.md#use-it-on-a-project-of-yours). The project is a folder on the machine, not on the laptop. Codex, Antigravity and Claude Code have to be installed and signed in there, by the same user and before Orchard starts. Orchard keeps its data in `~/.local/share/orchard`.

**Checks that need a server** have to start it themselves. On Linux a check has a network of its own, and nothing opens the one of the machine to it, also not "May use this computer's own network" in the project's settings.

**With Codex on Linux,** scripts of your project that start other programs through Node's `execSync` can fail with `EPERM` while a worker runs them. It is [a known problem of Codex](https://github.com/openai/codex/issues/41175), up to 0.180.0 at least. Orchard tells the worker about it, and its own checks do not have it.

## 6. Keep it running

So far Orchard ends when you close its terminal. As a service of your own user it stays after you log out, and starts again with the machine. Stop the one in the terminal with Ctrl-C first, because only one Orchard can have the data. Then, once:

```sh
mkdir -p ~/.config/systemd/user
cp ~/orchard/docs/orchard.service ~/.config/systemd/user/
systemctl --user enable --now orchard
loginctl enable-linger
```

Without the last command it ends some seconds after your last logout. If the machine refuses it, an administrator has to run `sudo loginctl enable-linger <user>` once.

**Sign in:** the service shows no link, because others may read its log. Ask for one in a terminal of the machine:

```sh
~/orchard/target/release/orchard link
```

Or from the laptop, with the user and machine from step 4:

```sh
ssh -t <user>@<machine> '~/orchard/target/release/orchard link'
```

You need a new one after each start of Orchard, because that signs everyone out.

| What | How |
|---|---|
| Is it running, and what did it say? | `systemctl --user status orchard`, `journalctl --user -u orchard` |
| Stop, start | `systemctl --user stop orchard`, `systemctl --user start orchard`. Agents are stopped, and their unsaved edits are kept apart. A check that ran starts again. |
| Another port | `systemctl --user edit orchard`, with the three lines below |
| A new version | Stop it **before** you change anything, because a running Orchard starts parts of itself from this folder. Then `git pull`, the [build](../README.md#build), and start it. If `docs/orchard.service` changed, copy it again as above and run `systemctl --user daemon-reload` before the start: the service uses its own copy. Orchard brings older data up to date by itself, and [you can go back](#go-back-to-the-older-orchard). |

```ini
[Service]
ExecStart=
ExecStart=/usr/bin/env mise exec -- target/release/orchard serve --port 4801
```

**After a crash** what ran is ended first, and then it starts again by itself. That usually takes some seconds, and at most about a minute. Programs of your own that you started elsewhere, such as `tmux`, go on and hold nothing up.

One case is left: something also ended the small process that watches over a worker, but not the worker. A task may then say that Orchard has not confirmed yet that the last worker stopped. It waits for programs of your own that you started after that worker, because Orchard cannot tell them from what the worker left. The end of the worker's log names them by number, and `ps -p` with the number shows which program it is. End them, or restart your computer. Then you can start the next worker.

If your copy of `orchard.service` says `KillMode=mixed`, that happens after every crash. Copy the file again as above.

**Memory.** If a worker or check needs too much, systemd does not stop Orchard because of it. The kernel can still pick Orchard itself. Then it starts again, as after a crash.

**Programs it doesn't find.** A service doesn't read your shell's settings, so its `PATH` is short: `~/.local/bin`, the system's folders and what mise adds. Accounts shows every folder that Orchard looked in. If yours is another one, add it with `systemctl --user edit orchard`, for example `Environment=PATH=%h/.npm-global/bin:%h/.local/bin:/usr/local/bin:/usr/bin:/bin` below `[Service]`, and restart it.

**Don't harden the file** with options such as `PrivateTmp`, `ProtectSystem` or `ProtectHome`. We tried them: they give the service its own view of the files, and then no check can build its sandbox. Orchard says so when it starts.

### Go back to the older Orchard

An older Orchard refuses data that a newer one has changed. So before the change Orchard copies what it needs, and says once where, for example `~/.local/share/orchard/private/before/data-35`. The number is the one of the data. It keeps the last three, on the same disk, so this is no backup. If the copy does not work, Orchard changes nothing and says why.

**What you did with the newer Orchard is not there afterwards.** It stays in the folder `newer`, and what already reached your repository or GitHub stays there.

1. Stop Orchard.
2. Put the copy in its place, all of it together. On a Mac the first line is `cd ~/Library/Application\ Support/Orchard/private`.

   ```sh
   cd ~/.local/share/orchard/private && mkdir newer &&
   for one in orchard.db* accounts.json projects notes threads.git; do
     if [ -e "$one" ]; then mv "$one" newer/; fi
   done &&
   mv before/data-35/* .
   ```

3. Go back to the older program, and [build it](../README.md#build). `git reflog` in `~/orchard` shows which commit you had before.
4. Start it. Delete `newer` once you are sure that you need nothing in there.
