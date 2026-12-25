# Containers

`check/Containerfile` holds what Orchard's Rust tests need on Linux. Build it with `podman build -t orchard-check containers/check`. It is Debian 13, because Orchard needs git 2.43 and Debian 12 has 2.39. [Issue 24](https://github.com/DrewRomanyk/Orchard/issues/24) is about running the full check there.

Start it with `--security-opt label=disable --security-opt unmask=ALL`. In our container a run in a closed room, or one that is held to a gateway, did not start without them, because Bubblewrap may not mount `/dev/pts` there. The container itself is then kept apart less strictly. The [runner](../crates/runner/README.md) says what they change for a check.

**Why Podman.** Compared on 2026-12-22 with Colima and Apple's `container`: it runs on Mac and Linux, starts a container in 0.2 s, and a program inside can start a sandbox of its own without Docker's protections being switched off. Docker Desktop costs larger companies money. For code from strangers on a Mac, Apple's is the better choice, because each container has a virtual machine of its own. With a network, a container of any of them reaches what listens on the Mac, Orchard too.

**Why checks use Bubblewrap and not Landlock or a container each.** Landlock leaves names of files, shared memory and most of the network open, so Orchard does not fall back to it. A container for each check needs the owner's tools in an image. We would choose that if a place forbids user namespaces for good, or if projects bring images anyway.
