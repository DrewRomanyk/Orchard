# One request, several ways to present it

v0 · Workers call this through `orchard mcp`, one of their [tools](../worker-tools/README.md). It saves the files, asks and ends the run. This page is the whole design, and [what is built](#what-is-built) lists the difference. The [input schema](input.schema.json) describes agent-authored content. The [decision](decision.json) and [failed dispatch](failure.json) examples are fictional. Their IDs are placeholders within a simulated task.

## Agent and Host responsibilities

Use `request_help` for an unresolved need. Recheck the current state before involving a human. Put one clear question, why it matters and what happens without a reply in the text. An unavailable runner should be able to ask for help without inventing choices. A decision needs a specific revision, alternatives with consequences and a recommendation. A permission request must name the scope.

Host responsibilities, outside the input schema:

1. Bind the authenticated actor, active lease, phase, task, space and idempotency key. Verify all references and redact evidence for the recipient. Assign the request ID, version, routing, urgency and expiry. A worker cannot choose a recipient or assert its own authority.
2. Route a worker to the Lead. Route a Lead to the designated authority, skipping the caller and previously visited identities. On timeout, use a configured backup, then the owner. If nobody is eligible, hold the affected work and surface a routing error. Deduplicate retries and keep the same request when escalating. A Host can open a failure request when no worker survives.
3. Resolve operational questions within existing authority. If a new grant or decision is needed, create a separate Host record bound to the exact request, subject revision, allowed response IDs, scope and expiry. Invalidate stale choices. A resolution, an approval and permission to dispatch are distinct. No answer grants nothing.
4. Recheck authorization and current state when applying any response. Wake only the affected phase. Preserve the decision and proof outside the conversation.

## Design links and text

For a design decision include `designRef` with the exact artifact and immutable snapshot. The Host determines whether the task requires a design from its accepted scope. It must hold a design decision with a missing, inaccessible, mismatched or stale reference even if the agent omits the field. Other decisions may concern a build or policy instead. Bind the reviewed design alongside the subject revision in the Host record and recheck both at response time. Never silently substitute the latest version.

The client shows the authorized artifact title and revision adjacent to the question. Open it in the inspector after checking access again. A terminal can show “Design · Inbox · r7” and the local reference. Show a newer revision as a separate comparison. If access is revoked, omit sensitive metadata and explain why the decision is held.

Default to plain text. An optional `textFormat` of `markdown` allows emphasis, lists and inline code in prose. Render other syntax literally, including links, raw HTML and images. Disable autolinking, network requests and terminal escape sequences. Labels stay plain. Start with structured references outside the prose. Add inline reference spans only if repeated comparisons make separate links awkward.

## Presentation

The text must suffice for a CLI or screen reader. Render proposal fields as inert content. The client may resolve a presentation reference to a versioned [A2UI surface](https://a2ui.org/concepts/catalogs/) from the same access scope. Validate that artifact separately against the negotiated renderer version. A restricted catalog alone is not enough, because A2UI lets a component name another catalog and passes unknown functions to the agent. So accept only one new surface with an ID that the Host assigned, made of Orchard's own parts and literal text: no bindings, data, functions, actions or Markdown. The Host checks it when it is saved and the client before it is drawn. No renderer is built. If unavailable, incompatible or denied, show the text. If required evidence is missing, withhold approval.

Start with read-only comparison, timeline and evidence components. No remote code, external fetches, agent functions or action handlers in that surface. Keep identity, the requested scope and confirmation controls in trusted client UI. A generated label, link or [A2UI event](https://a2ui.org/concepts/actions-and-functions/) is never an approval. A future HTML exhibit belongs in an isolated viewer with no Host capabilities.

## What is built

- **Who gets it:** the project's Lead first, if there is one that may take it. The owner gets it otherwise, when the Lead passes it up, or after 15 minutes. There is no other backup, urgency or expiry.
- **What it is about:** `subjectRevision` has to be the current approval, such as `publication-2`. `designRef.artifactRef` names a heading of the approved design, joined by hyphens. Its `revision` is not compared.
- **An answer** counts only for the wording and the approval it was given for. It reaches the phase as a message and starts no worker. A permission is such a message too and opens nothing in the sandbox.
- **Not built:** a renderer for `presentation`, Markdown for `textFormat`, checking or redacting `evidenceRefs`, and holding back a design decision without a `designRef`. The first two are ignored and the text is shown as it is. References are shown as words.
