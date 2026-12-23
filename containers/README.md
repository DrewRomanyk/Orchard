# Containers

`check/Containerfile` holds what Orchard's Rust tests need on Linux. Build it with `podman build -t orchard-check containers/check`. It is Debian 13, because Orchard needs git 2.43 and Debian 12 has 2.39. See the [comparison](../docs/reviews/containers.md) and [issue 24](https://github.com/DrewRomanyk/Orchard/issues/24).
