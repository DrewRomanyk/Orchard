# Web client

The page people use. It shows what the Host says and asks the Host to change things. It has no authority. After the session ends it keeps only how the owner wants it to look.

## Nested Context

_None yet._

## Commands

Run these in `web`, each after `mise exec --`.

| Command | Does |
|---|---|
| `pnpm install --frozen-lockfile` | Installs the pinned packages |
| `pnpm dev:mock` | Opens the page on a made-up story, without a Host. The terminal shows the code. Every component in every state is at `/components/`. |
| `pnpm dev` | Opens the page and sends `/api` to the Host at `ORCHARD_HOST`, by default `http://orchard.localhost:4777` |
| `node scripts/check.mjs` | The types, the unit tests and the build. `pnpm typecheck`, `pnpm test` and `pnpm build` do one each. |
| `pnpm test:browser` | Builds, then runs every journey and every component at desktop and phone size against the mock |
| `pnpm test:host` | Builds everything, then walks the main path against the real Host with a stand-in agent |

## Rules

- [`types.ts`](src/api/types.ts) is the contract with the Host. It lists the routes. The types come from [the Host's](../crates/host/src/types.rs): change them there, then run `ORCHARD_WRITE_TYPES=1 cargo test -p orchard-host --lib types`, which writes [`generated.ts`](src/api/generated.ts). A Host test fails while the two differ.
- [`host.ts`](src/api/host.ts) is the only place that talks to the Host or holds what it said. Read with `useRead`, change with `useChange`. Never show success before the answer. A page that rests on several reads gives them to `Wait` as one with `together`, so one that is late or refused never leaves it blank. The frame and the lists of work share `useWork`. Do not take something as missing before the read that names it is here.
- Every decision goes through `useShown` and `Act` ([`shown.ts`](src/ui/shown.ts), [`parts.tsx`](src/ui/parts.tsx)). Give `useShown` all facts on screen the decision rests on, and send only what `onAct` hands you. If one of them changes, the button stays off until the owner says they read the change. A confirmation uses `useConfirmed`, so it ends with the state it was given for. A change that the owner waited for and that takes nothing from what they read counts for nothing: a check that only went on or passed, and the first answer of a tool that Orchard was still asking. The function that names a change then says nothing.
- Text the owner types goes in `useWords`, with what it is about. If that changes, their words stay as an old draft and are never sent by themselves.
- Every update of Orchard ends the sessions. So a page that was there before the next sign-in loads itself again, and never goes on with its old script. It keeps what the owner is writing, in memory only, and waits with loading as long as there is something. So text that the owner types belongs in `useDraft` or `useWords`, never in a `useState`.
- Put a `Place` beside anything that can be refused. The refusal appears there and takes the focus.
- Draw every text Orchard did not write with `Inert`, or `Doc` for a design. Use `plain` where only a string fits. Never set HTML, and never turn such text into a link. Frame a worker's or the Lead's words with `Said`, or `Quote` inside a sentence. They are never a card's title.
- Ask for changes by one exact commit or set-aside ref, and check that the answer names the same one.
- [`frame`](src/frame) is what stands around every page: the sidebar, on small screens in a drawer. [`state.ts`](src/frame/state.ts) says in one word what a task is at. Only the Host's inbox says that something needs the owner; never work that out from other facts. [`find.ts`](src/frame/find.ts) is what the search looks at: add a page without a row in the sidebar there. Whatever takes over the whole screen makes `[data-frame]` inert.
- What the owner chose for the look is in [`settings.ts`](src/ui/settings.ts), the only place that keeps anything in the browser. The Host has no place for it yet. [`look.ts`](src/ui/look.ts) lists the looks there are. The build also makes a small script of it, which `index.html` runs before anything is drawn, so the wrong look never flashes. It imports nothing for that reason. Write a time with `When` or `useClock`, so 12 or 24 hours counts everywhere; a unit test looks for other ways.
- [`window.ts`](src/ui/window.ts) writes what the browser shows outside the page: the title, and on the icon of the installed app how many things need the owner. [`sw.js`](public/sw.js) is the service worker. It only says in a sentence that the Host is away. It must never keep a page or an answer: the Host's own page always comes first, and so a later version can always change or remove the worker.
- Words for states live in [`words.ts`](src/ui/words.ts). People do not know "generation" or "publication". Say worker, approval and revision.
- The Host serves the page with a strict content policy. No inline styles or scripts, no `style` props, and nothing from another address.
- [`routes.tsx`](src/routes.tsx) lists every address and what it opens. An address is a promise, so never take one away; `routes.spec.ts` opens them all. They live after the `#`, because the Host serves one page. What is chosen or open inside a page stands in its query, so Back and a bookmark find it. [`route.ts`](src/ui/route.ts) is our own small router: it reads the address, takes out a one-time code, and brings the owner back to the row they left. In a task, `show` is the tab of the page and `beside` is what stands next to it on a wide screen, or without room a tab as well; both draw [`Shown`](src/screens/Shown.tsx), and never the same thing twice. Changes, checks and the log have the phase as their key, because how far one was read says nothing about another. The overview stays mounted behind the other tabs, so what the owner chose or wrote there is kept. Write a link as `href([...])`, change the page with `go`, and never call `history.pushState` elsewhere. We tried TanStack Router and took it out: its history, scrolling and hash addresses needed as much code of ours beside it.
- New parts of the page use [`components`](src/components), copied from shadcn/ui on Base UI and fitted to Orchard. Add one only when something uses it, and show it with all its states in [`components/main.tsx`](components/main.tsx). A build never contains that page. Leave out `lucide-react`, `cmdk` and `tw-animate-css`, which shadcn/ui would add: we have our own icons, `CommandDialog` and transitions.
- Colors, type, corners and shadows come from [`theme.css`](src/theme.css), and nothing else exists as a class. Green is Orchard and what one can do, amber only means that something needs the owner, blue is being worked on. A card that waits for the owner has an amber edge ([`cardVariants`](src/components/card.tsx)), and what one can do in it stays green. Each color holds its light and its dark value, so no component needs `dark:`. `data-scheme` on `<html>` chooses one. `data-theme` chooses a theme, which has its own list of surfaces, lines and what one can do. Colors that mean something are the same in each, and `theme.test.ts` compares every contrast with Orchard's own. `touch:` is for fingers and small screens.
- [`styles.css`](src/styles.css) is the look of the present screens. It lies in a layer below the classes of the components, so both can stand on one page. Delete its rules together with the screens they are for.
- [`mock`](mock) runs in a server, never in the page. [`fixtures`](src/api/fixtures) are sample answers that only tests and the type check read. Name each after its type, such as `task-stopped.json`. The Host's contract test writes the ones in `fixtures/host`; never edit those.
- Packages need a permissive license. A test checks every package that is installed. This is why Vite stays on 7 (Vite 8 brings in `lightningcss`, MPL-2.0), why [`tailwind.ts`](scripts/tailwind.ts) stands in for Tailwind's own plugin, which brings it in too, and why the accessibility check in [`orchard.ts`](tests/browser/orchard.ts) is our own.
- A package may run a script during the installation only if [`pnpm-workspace.yaml`](pnpm-workspace.yaml) allows it. None does now. The installation fails on a new one until somebody decides.
- [`offline.mjs`](scripts/offline.mjs) installs in a sandbox, for workers and checks. Try it there after an update of pnpm: `ORCHARD_CHECK="node web/scripts/check.mjs"` with the [self check](../docs/first-tasks/README.md#orchards-own-checks-inside-orchard).
