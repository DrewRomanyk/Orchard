# Containers for checks

Drew agreed to Podman on 2026-12-22, as long as it does not get in the way of our goals.

**Podman, on Mac and Linux.** It starts quickly, and of the two that run on both systems it is the one where a program inside can start a sandbox of its own without switching protections off. Orchard only needs `run`, `--network none` and `-v`, which all three understand, so another one can take its place.

Compared by the Lead (Claude Opus 5.6) on 2026-12-22, on a Mac with M1 Max, 32 GB and macOS 27.2. Each got 6 processors and 8 GB. No second model has reviewed this.

| | Podman 6.2.1 | Colima 0.10.3 | Apple `container` 1.8.0 |
|---|---|---|---|
| Runs on | Mac and Linux | Mac and Linux | Mac only |
| Separation | All containers share one virtual machine | The same | **Each container has a virtual machine of its own** |
| Start and stop a container | 0.19 s | 0.19 s | 0.87 s |
| `--network none` cuts it off | Yes | Yes | Yes |
| With a network, reaches programs on the Mac | **Yes** | **Yes** | **Yes** |
| A sandbox inside (bubblewrap) | Yes, with the container's own `/proc` and `/dev` | Only with Docker's protections switched off | Yes, with the container's own `/proc` |
| Build Orchard without a network | 35 s | 34 s | 33 s |
| Memory while idle | The virtual machine stays on | The same | None for containers |
| License | Apache 2.0, with parts under GPL 3 | MIT | Apache 2.0 |

Podman stays a separate program that Orchard calls and does not ship, so its GPL parts do not touch Orchard's own license. Docker Desktop was left out because larger companies have to pay for it.

**Choose Apple's instead** for code from strangers on a Mac, because of its stronger separation.

**Cutting the network off matters.** With a network, a container can reach what listens on the Mac, including Orchard. So a check gets none, and packages are downloaded in a step before it.

## Orchard on Linux

**Agents start and are stopped there. Checks do not run yet,** because they need the Mac's `sandbox-exec`.

Counted in Podman without a network, each test file in a container of its own:

| | Image | Passed | Failed |
|---|---|---|---|
| Before | Debian 12, git 2.39 | 373 | 99 |
| Now | Debian 13, git 2.47 | 426 | 52 |

The comparison above had counted 379 and 93 before. Six tests are new. The parts without checks also pass on Ubuntu 24.04 with git 2.43.

**The 52 that still fail all need a check to run.** Orchard says that this system has no sandbox for checks, and then there is no result to accept.

| File | Failed | Of |
|---|---|---|
| `killed-host` | 38 | 39 |
| `what-is-told` | 6 | 23 |
| `held-checks` | 3 | 3 |
| `seven-steps` | 3 | 4 |
| `right-repository` | 2 | 2 |

Each stops at its first check, so something else may still show behind it.

**What was wrong, besides the sandbox**

| Seen | Cause | Now |
|---|---|---|
| No agent started | `dash` calls the limit for processes `-p`, not `-u` | A step of `orchard` sets the limits, without a shell |
| Leftover processes | They were found and ended. Nothing collected them, because the first program of a container often does not. | `run-checks` and its tests ask what still runs |
| Other bytes in a copy | Git 2.39 does not know a setting that Orchard relies on, and says nothing | Orchard needs git 2.43 and refuses an older one |
| A locked folder could not be removed or moved | Before version 6.6, Linux cannot change rights without following a link | It holds the folder first |
| A name that a Mac takes for `.git` was saved | Git only looks for it on a Mac | It always looks |
| Antigravity's hook refused everything | `jq` was missing | It is in the image, and Orchard says so |
| Demo and sign-in | The tests expected `TMPDIR` and a git checkout | They need neither |

Two more were found by reading. The limit for processes counted no threads, which Linux does. And a worker was recognized by the time of the clock, which changes when the clock is set.

Tests that only exist for the Mac, among them those of the sandbox, are not built on Linux. So passing all others would not yet prove that checks are safe there. See [issue 18](https://github.com/DrewRomanyk/Orchard/issues/18).

## Not tried

A real Linux machine, one whose clock is set while a worker runs, Intel processors, the web client's browser tests, Orchard starting a container by itself, and long use.
