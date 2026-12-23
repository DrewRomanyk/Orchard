# Start on Linux

The shortest way that worked, from a new machine without a screen to the page in the browser of your laptop. Tried on 2026-12-23 on a fresh Ubuntu 24.04 server with an ARM processor, 4 processors and 4 GB of memory. The work there was done by a script and not by a real agent. We did not try an Intel or AMD processor.

You need a normal user who may use `sudo`, and `ssh` from the laptop to the machine.

## 1. Install what is missing

A compiler, git, `jq`, which Antigravity needs, and the sandbox that checks run in. Ubuntu lets nobody build such a sandbox until an administrator allows it for this one program, which the last two commands do.

```sh
sudo apt update
sudo apt install -y build-essential curl git jq bubblewrap apparmor-profiles
sudo install -m 644 /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/
sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict
```

Then [mise](https://mise.jdx.dev/installing-mise.html), which brings the right versions of everything else:

```sh
curl -fsS https://mise.run | sh
export PATH="$HOME/.local/bin:$PATH"
```

A new login finds `mise` without the second line. If you'd rather not run a script from the network, mise also has [signed packages](https://mise.jdx.dev/installing-mise.html#apt).

## 2. Get Orchard and build it

Clone it to where it can stay, because the program reads its page and packs from there:

```sh
git clone <address of this repository> ~/orchard
cd ~/orchard
```

If the repository asks for a sign-in, a new machine has none yet: add an [SSH key](https://docs.github.com/en/authentication/connecting-to-github-with-ssh) to your GitHub account, or use `gh auth login` from the package `gh`.

Build it with the [four commands in the README](../README.md#build).

## 3. Start it

```sh
mise exec -- target/release/orchard serve
```

It should say "Checks run in a sandbox made by /usr/bin/bwrap". If not, it says what to do. Leave this terminal open: Orchard ends with it. Add `--demo` for a look at a made-up project, without an account.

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
