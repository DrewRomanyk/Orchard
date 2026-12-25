---
name: cleanup
description: "Use when asked what a codebase no longer needs, or when retiring a feature flag, old path, dead code or stale text. Skip active ramp decisions."
---

**Find first and change nothing.** List candidates by gain against risk, each with its size and evidence. Look for remaining readers: clients, data, jobs, outside callers and plans that wait for it. Full exposure or a lack of callers is no proof alone. If unsure, name the missing evidence and when to look again.

**Remove what is approved,** with all that serves only it. Each change gets a fresh thread, a short brief and at most about 100,000 tokens of context. Keep tests of surviving behavior, and settings that deployed readers use. Posting and deleting outside data each need their own authority.

**Shortened text loses gaps first.** A fresh reader compares old and new for a lost limit, a changed meaning, a gap that reads as closed and a trial that reads as more than it was.

Give `verify` the surviving path and oldest supported reader. Return to `rollout` if the winner is uncertain.
