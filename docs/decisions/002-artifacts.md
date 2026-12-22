# 002 · Attach context independently of automation

Proposed. Only the dependency graph algorithm has executable coverage. See the [phase inbox proposal](../phase-inbox.md) for delivery, attention and recovery.

A link answers what matters to a task. A subscription answers which changes deserve attention. A gate answers what must be true before a particular action. Linking an artifact creates neither a subscription nor an execution grant.

- **Artifact** identifies one resource by space, connection, provider kind and stable external ID. Its URL can change. Store the source revision, observation time and permitted metadata. Fetch sensitive bodies only when needed and authorized.
- **Task link** joins an artifact to a task or phase with a role such as reference, requirement, implementation or rollout. Pin a reviewed snapshot or follow the latest state. Both may coexist. Never silently replace an approved revision.
- **Subscription** selects event types, recipient, cursor and expiry. A connector rechecks authoritative state after deduplication. A stale or inaccessible source cannot satisfy a required check.
- **Gate** evaluates policy on a named revision, environment and action. Show pass, fail, blocked or unknown with evidence. Reevaluate immediately before the effect. Source-system protections still apply.

| Right-hand inspector | Useful context | Optional reaction |
|---|---|---|
| Google Doc | Approved snapshot, latest revision and diff | Material change opens a review request |
| Jira | Acceptance criteria, status, owner and linked work | Reopened issue goes to intake |
| Pull request | Dependency graph, head revision, checks and required reviews | Head change invalidates affected proof |
| Feature flag | Environment, exposure, cohort metrics, window, owner and retirement criteria | Missing data holds expansion and schedules a recheck |

The connector supplies typed data and action descriptions. Start with Orchard-rendered inspector blocks and a fallback card with status, freshness and a source link. Later allow isolated custom panels with scoped capabilities. Never hand provider tokens to panel code. On small screens open the inspector as a full-height detail view and preserve the return position.

## Stacked changes

Model prerequisites as a directed acyclic graph. A is the base for B and C. B is the base for D and E. A failure in B affects D and E, while C remains independent of B. A later change can depend on both branches. GraphQL is an optional query transport. Keep general references separate from strict prerequisites so mentions can form cycles.

A base update may change the effective diff of descendants. Re-fetch the stack and reevaluate impacted checks against current heads and target branches. A green dependency alone never authorizes a merge. On a conflicting base, show the blocking path and a proposed resolution. Require explicit authority for any restack, merge or rollout.
