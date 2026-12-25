---
name: refactor
description: "Use when simplifying code, moving responsibility or removing duplication while preserving existing observable behavior. Use cleanup for feature retirement."
---

Name the behavior to preserve: errors, order, stored data, public interfaces. Find the owner of each rule and remove other copies of its decision. Start where the gain is large and the risk small, and try a new pattern in one place first.

Each change gets a fresh thread, a short brief and at most about 100,000 tokens of context. Prefer deletion or relocation over generalization. Run the same cases at the real boundary and measure the size, before and after. Explain duplication that stays by its concrete differences.

Give `verify` both builds with these cases. Bring up a change of behavior as a separate decision.
