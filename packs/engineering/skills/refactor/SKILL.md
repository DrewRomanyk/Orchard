---
name: refactor
description: "Use when simplifying code, moving responsibility or removing duplication while preserving existing observable behavior. Use cleanup for feature retirement."
---

Identify behavior to preserve, including errors, ordering, persisted data and public interfaces. Capture a characterization case at the real boundary. Find the owner of the invariant and eliminate duplicated decisions there.

Prefer straightforward deletion or relocation over speculative generalization. Isolate intentional product changes in a separate decision. Replay before and after with the same fixtures. Explain any remaining duplication by the concrete differences that require it.

Give `verify` the before and after builds with the same characterization cases. If behavior must change, surface that choice separately.
