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

It builds there unchanged. Of 472 tests, 379 passed and 93 failed, the same tests in all three. Most failures have two causes:

1. **Agents do not start.** [limits.rs](../../crates/runner/src/limits.rs) uses `ulimit -u`, which the `/bin/sh` of Debian and Ubuntu does not know. With bash in its place, 407 passed and 65 failed.
2. **Checks do not run,** because they need the Mac's `sandbox-exec`. That explains at least 42 of those 65.

The rest are single cases, such as leftover processes that are not found. Tests that only exist for the Mac, among them those of the sandbox, were not built at all. So passing these 472 would not yet prove that checks are safe on Linux. See [issue 18](https://github.com/DrewRomanyk/Orchard/issues/18).

## Not tried

A real Linux machine, Intel processors, the web client's browser tests, Orchard starting a container by itself, and long use.
