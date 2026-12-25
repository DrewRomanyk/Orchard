# Containers

`check/Containerfile` holds what Orchard's Rust tests need on Linux. Build it with `podman build -t orchard-check containers/check`. It is Debian 13, because Orchard needs git 2.43 and Debian 12 has 2.39. See the [comparison](../docs/reviews/containers.md) and [issue 24](https://github.com/DrewRomanyk/Orchard/issues/24).

Start it with `--security-opt label=disable --security-opt unmask=ALL`. In our container a run in a closed room, or one that is held to a gateway, did not start without them, because Bubblewrap may not mount `/dev/pts` there. The container itself is then kept apart less strictly. The [runner](../crates/runner/README.md) says what they change for a check.
