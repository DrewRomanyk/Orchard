# Watch an artifact for a phase

Draft v0 · No live endpoint. The [input schema](input.schema.json) describes what an agent may ask for. The [example](example.json) is fictional.

The subscription belongs to the phase, so it outlives the agent that asked for it. A type fixes which events exist. A PR has checks and a head. A design has observed and published revisions. The schema checks the event kinds of these built-in types. An extension registers its own type and kinds, such as `jira_issue`, and the Host rejects any it does not know.

`cursor` closes the gap between reading an artifact and watching it. The Host returns one with every read, taken at the same moment as the state, and delivers matching changes recorded after it. A revision cannot do this job, because several events can share one. If the Host cannot place the cursor, it sends the current state and says so. A phase may watch one artifact more than once, and each subscription is matched on its own.

| `delivery` | Effect |
|---|---|
| `observe` | Update the task context. Wake nobody. |
| `batch` | Hold until the next safe boundary, then send one digest. |
| `wake` | Schedule a waiting phase, subject to [dispatch policy](../../docs/decisions/003-dispatch.md). On a Claude subscription this asks the owner. |

An agent cannot ask to interrupt, name a phase or recipient, or set a priority. Those come from the authenticated session and Host policy. The Host checks `artifactType` against its own record, confirms access, and applies the space's expiry limit. A subscription grants no permission to act on the artifact.

See the [Initiative C proposal](../../docs/proposals/initiative-c/README.md) for delivery and recovery.
