# 001 · One Host, replaceable clients and execution

Accepted direction.

**Why.** A task can outlive a chat, a provider or a computer. Orchard keeps intent, decisions, evidence and waits. Providers keep their own sessions and sign-ins. A thread links to work and does not own it.

## Boundaries

- **One Rust program with parts that do not leak.** `core` has pure rules without transport or storage and proposes. The Host authenticates, checks policy, stores and starts. The command line and the page use the same authenticated operations over HTTP and an event stream.
- **SQLite and one writer for each space.** Before several teams share one Host it needs PostgreSQL with keys, authorization and isolation tests for each of them. Writing offline in several places is put off.
- **A stricter policy always wins,** and consent in Orchard is never an exemption from a provider's terms. Run each provider's unmodified tool with its own sign-in, and never hold, copy or share its credentials.
- **One owner for retries and waits in each run.** That is Orchard, also behind a plugin.
- An extension does something, a pack hands out text, and a private profile sets defaults. The code that loads them uses only `core`. It never sees storage or the Host.

## Licence

**Apache-2.0, decided by the owner on 2026-12-28.** Its parts have permissive licences, and a new one needs one too. The page's components are changed copies from shadcn/ui, so [their notice](../../web/src/components/LICENSE-shadcn-ui) stays beside them. Whoever hands out a built program adds the notices of its packages, which nothing does yet.

## Spaces and sharing

Not built beyond one space. **Space** is the word for who owns data and where it ends. A project has one home space and is private at first. A link gives no access by itself. One Inbox can show what several spaces have, but each action is checked in the space it belongs to, and events between projects need an agreement of their own that can be taken back.

## Integration surface

One [MCP bridge](https://modelcontextprotocol.io/specification/latest/server) stands before the Host, with narrow tools such as [request help](../../contracts/request-help/README.md) and [submit feedback](../../contracts/submit-feedback/README.md). Who acts, and where, comes from the session. There is never a tool that sends as the user or grants rights. Events and authorization stay in the Host, also while a client is away.
