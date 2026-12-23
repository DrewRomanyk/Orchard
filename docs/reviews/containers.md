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

**Agents start and are stopped there, and checks run in a sandbox.** It promises the same as the one on a Mac. The [runner's notes](../../crates/runner/README.md#checks) list each promise with the test that tries to break it, and what an administrator has to do once.

Counted without a network, each test file in a container of its own:

| | Where | Passed | Failed |
|---|---|---|---|
| At first | Podman, Debian 12, git 2.39 | 373 | 99 |
| Agents start | Podman, Debian 13, git 2.47 | 426 | 52 |
| Checks run | The same | 599 | 0 |
| Checks run | Virtual machine, Ubuntu 24.04.5 with AppArmor's restriction, git 2.43 | 598 | 1 |

The one in the virtual machine is not always the same: two tests expect at least so many random interruptions, and a fast computer is done sooner. They have nothing to do with checks, see [issue 53](https://github.com/DrewRomanyk/Orchard/issues/53). The 52 from before all needed a check to run. There are more tests now, because those of the sandbox and of checks run on both systems, and Linux has some of its own.

**Why bubblewrap**

| | Bubblewrap | Landlock with a filter for system calls | A container for each check |
|---|---|---|---|
| Hides that a file exists | Yes, it is not there | No, names and sizes stay visible | Yes |
| No network | Yes, of its own | TCP ports from version 6.7 on. The rest needs the filter. | Yes |
| Ends everything a check started | Yes, the kernel does | No, Orchard would have to search | Yes |
| Other programs and shared memory | Of its own | Signals and abstract sockets from version 6.12 on. Shared memory stays shared. | Of its own |
| Needs an administrator | On Ubuntu 24.04 once. On many others not. | No | For Docker yes. For Podman to install it. |
| Unsafe code in Orchard | None | None with a package for it | None |
| Uses the owner's tools as they are | Yes | Yes | No, they have to be in an image |

Orchard does not fall back to Landlock, because it cannot keep all the promises. We would choose again if a place we need forbids user namespaces for good, or if each project brings an image for its checks anyway. Then a container for each check is the better one.

**What is proven where**

| | Podman on a Mac | Virtual machine with Ubuntu 24.04.5 |
|---|---|---|
| Kernel | Fedora's, SELinux on | Ubuntu's 6.8, AppArmor's restriction on |
| Process list | The container's. Its own only with two protections of the container off. | Its own |
| Attacks on each promise | All refused, except that command lines, sockets and mounts can be listed | All refused |
| Removing each protection once | Its test fails. For `bpf`, `perf_event_open` and `userfaultfd` only the unit test does, because Podman's own filter gives the same answer. | Tried for the links, the leash that is gone and the calls that a container hides. Their tests fail there. |
| Memory of a crashed check | Its limit was looked at | The kernel's log says that nothing was collected. With a limit of 0, Ubuntu's collector started. |
| Processor | ARM | ARM |

**Nothing ran on an Intel or AMD processor.** The runner compiles for them, and the numbers of the system calls were compared with the `libc` package. `scripts/try-linux-sandbox.sh` attacks the same room on any computer, connects to nothing outside and changes nothing.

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

**Still only on a Mac:** `self_check`, which runs this repository's own checks in the sandbox and needs the versions of tools that mise pins, `locks` and other cases about things that only macOS has. See [issue 18](https://github.com/DrewRomanyk/Orchard/issues/18).

## Not tried

A Linux computer that is not a virtual machine on a Mac, one whose clock is set while a worker runs, Intel processors, the web client's browser tests, Orchard starting a container by itself, and long use.
