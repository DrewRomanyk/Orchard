# Web client

The page people use. It shows what the Host says and asks the Host to change things. It has no authority and keeps nothing after the session ends.

## Nested Context

_None yet._

## Commands

Run these in `web`, each after `mise exec --`.

| Command | Does |
|---|---|
| `npm ci` | Installs the pinned packages |
| `npm run dev:mock` | Opens the page on a made-up story, without a Host. The terminal shows the code. |
| `npm run dev` | Opens the page and sends `/api` to the Host at `ORCHARD_HOST`, by default `http://127.0.0.1:4317` |
| `npm run typecheck`, `npm test`, `npm run build` | The checks that `scripts/check.mjs` runs |
| `npm run test:browser` | Builds, then runs every journey at desktop and phone size against the mock |

## Rules

- [`types.ts`](src/api/types.ts) is the contract with the Host. Change it only together with the Host.
- [`host.ts`](src/api/host.ts) is the only place that talks to the Host or holds what it said. Read with `useRead`, change with `useChange`. Never show success before the answer.
- Draw every text Orchard did not write with `Inert`, or `Doc` for a design. Use `plain` where only a string fits. Never set HTML, and never turn such text into a link.
- What the owner is about to approve, accept or answer must not change under their finger. Pin it and offer the newer one.
- Words for states live in [`words.ts`](src/ui/words.ts). People do not know "generation" or "publication". Say worker, approval and revision.
- The Host serves the page with a strict content policy. No inline styles or scripts, no `style` props, and nothing from another address.
- [`mock`](mock) runs in a server, never in the page. [`fixtures`](src/api/fixtures) are sample answers that only tests and the type check read. Name each after its type, such as `task-stopped.json`.
- Packages need a permissive license. A test checks the lockfile. This is why Vite stays on 7 (Vite 8 brings in `lightningcss`, MPL-2.0) and why the accessibility check in [`orchard.ts`](tests/browser/orchard.ts) is our own.
