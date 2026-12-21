---
name: verify
description: "Use when proving a build meets agreed cases, replaying a regression or checking visual parity. Use review for an open-ended critique."
---

Start from the approved cases, reference revision and target build. Use the repository's journey driver, stable fixture and real execution path. Keep customer data and live effects out of a test.

For a regression or a new high-risk check, demonstrate sensitivity on a known failing version or controlled negative fixture when possible. Confirm the intended failure reason. Then exercise the candidate. Distinguish a missing test environment from a product failure.

Assert observable outcomes. For a retry, assert how many effects occurred across all attempts. For a UI, compare the same state, viewport and data to the reference, exercise keyboard behavior and report any meaningful difference. Leave subjective acceptance to the designated reviewer.

For each case return the build, reference, environment, fixture, replay command, expected and observed result, evidence location and pass, fail or blocked status. Distinguish simulation from live execution. Never silently update the expected outcome to make a check pass.
