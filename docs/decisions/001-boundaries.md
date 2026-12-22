# 001 · One Host, replaceable clients and execution

Accepted direction. The access model and interfaces below are proposals until exercised by two implementations.

## Why

A task may outlive a chat, provider or computer. Orchard keeps project intent, decisions, evidence and waits. Providers keep their own sessions and authentication. A thread links to work. It does not own the work.

## Boundaries

Start with a Rust modular monolith. Keep pure rules free of transport and storage dependencies. The engine proposes transitions. The Host authenticates, checks policy, commits state and dispatches. The daemon is the long-running Host process. The CLI and the React, strict TypeScript and Vite client consume the same authenticated operations over HTTP and a resumable event stream. The product and default client are both called Orchard.

Use SQLx and SQLite locally. Use PostgreSQL with scoped keys, authorization and isolation tests before hosting multiple teams. Keep large artifacts in a private object or file store. Expect separate migrations per backend. One authority writes each space. Offline multi-writer sync is deferred.

One adapter may hand off to T3 Code or an approved Omnigent instance. Choose one owner for retries and waits per run. An extension implements behavior, a pack distributes reusable content and a private profile configures defaults. The code that loads packs and runs extensions uses only core, which decides which reports can be facts. It never sees storage or the Host. Extensions declare typed preferences. A stricter organization policy always wins. Negotiate versions and capabilities independently per interface. Test compatibility through recorded command and event cases before declaring a stable version.

## Spaces and sharing

Use **Space** as the provisional ownership and data boundary. A project has one home space and is private by default. Grant access to people or groups, or explicitly share with the space. A project can appear under multiple collections or as a shared link elsewhere without duplicating ownership. A link confers no access by itself.

An All Projects view and one Inbox aggregate authorized items with source badges, filters and favorites. No global switch is necessary. Respect organization restrictions on mixing results. Keep credentials, caches and search indices separate. Resolve actions against the source space and show the account before dispatch. Revocation removes cached access. Cross-project events require a separate, revocable agreement on direction, event types and fields.

## Integration surface

Build one [MCP bridge](https://modelcontextprotocol.io/specification/latest/server) over the Host. Expose scoped resources for a task brief and permitted artifact snapshots. Expose narrow tools to attach evidence, propose a wait, [request help](../../contracts/request-help/README.md) or [submit feedback](../../contracts/submit-feedback/README.md). Resolve actor and scope from the authenticated session. Never expose a universal send-as-user or grant tool. Runtime plugins can package the bridge, skills and native hooks. Durable event ingestion and authorization remain in the Host even while a client is disconnected.
