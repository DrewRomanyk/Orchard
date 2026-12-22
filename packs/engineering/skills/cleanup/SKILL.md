---
name: cleanup
description: "Use when retiring a feature flag, obsolete compatibility path or dead implementation after verifying remaining readers and recovery needs. Skip active ramp decisions."
---

Prove which path survives and which clients, data, jobs or external callers still depend on the old behavior. Check the support window, current telemetry and rollback plan. Full exposure alone does not establish safe deletion. If uncertain, return the missing evidence and a recheck condition in the task. Keep issue updates as drafts unless posting is authorized.

When authorized, remove obsolete code and its stale fixtures together. Replay the surviving path and compatibility cases. Keep remote configuration available until deployed readers no longer need it. Separate code removal from irreversible external deletion. Require distinct authority for each effect.

Give `verify` the oldest supported reader and surviving path. Return to `rollout` if the winning path or observation window is uncertain.
