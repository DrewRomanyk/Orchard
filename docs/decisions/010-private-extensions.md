# 010 · Private extensions

**Proposed on 2026-12-23.** Built are steps 1 and 2 [below](#steps): a bundle can be attached, and its packs count. The rest waits for the list of gaps from a private setup. The formats are in [the contract](../../contracts/bundle/README.md), and [a table](../../contracts/bundle/needs.md) helps to compare them with one's own needs.

## Why

Somebody may need things that can never be in this repository: kinds of artifacts of their own, links to internal tools, their own workflows and their own way to run agents. They should keep these in a private repository, attach it to an unchanged Orchard, and update both separately.

## Decision

**One folder, a bundle, with one manifest.** It names packs, extensions, kinds of artifacts, connectors and runners. Packs and extensions keep their formats. New are only the manifest, the kind and the connector.

```mermaid
flowchart LR
  subgraph private [Private repository]
    B[bundle.json] --- P[Packs] & K[Kinds] & C[Connectors] & E[Extensions] & R[Runners]
  end
  subgraph orchard [Orchard, unchanged]
    H[Host: decides] --> W[Page: draws]
  end
  P -- text --> H
  K -- descriptions --> H
  C & E & R -- reports --> H
  O[Owner] -- attaches, allows, approves --> H
  T[Internal tool] --- C
```

### 1. Attach, allow, update

- **Attach.** `orchard serve --bundle <folder>`, as `--packs` today, and later Settings, Extensions, "Add a folder". As with a project, the owner sees the real path first. Text and descriptions count from then on, because they run nothing.
- **Allow.** Attached is not allowed. No program of a bundle starts before the owner allowed it once on the page. The page shows for each program: its command, what it reads and from which addresses, what it can change, and the command that gives its token. Reading and acting are two switches. A third says whether agents may get what was read, because it then goes to the provider of the model. It is off at first.
- **Ask again** when any of these lines changes, and show before and after. Changed code behind the same lines does not ask. It came with the owner's own `git pull`, and asking at each one would teach them to tap without reading.
- **Update.** Each file carries the number of its format, and nothing names a version of Orchard. A bundle with a newer format, an unknown field or parts that do not fit each other is refused as a whole, with one sentence that says what to do. If a format changes, Orchard reads the old one for at least one more release.
- **After a refusal or a removal,** what exists stays. A task has its copy of the workflow, as today. An artifact keeps its last state together with the description of its kind, so Orchard can still draw it and says how old it is.

### 2. Kinds are descriptions, and Orchard draws them

A kind has a name, one of Orchard's 58 icons, optional stages and up to 24 typed fields. The connector gives the values. The page's security policy forbids foreign scripts, and this way it can stay as it is.

**This cannot show** anything to click or fill in, live or interactive charts, maps, embedded pages, or colors and a layout of its own. For these there is a picture that the connector made, a table or a link to the tool.

### 3. Connectors read, and maybe act

A connector is a small program, run like an extension: JSON lines, a time limit, nothing inherited, all results or none. It says which addresses it knows. When the owner pastes such a link, Orchard asks it for title, stage, state, what comes next and the fields. Orchard decides when to ask: when the link is opened, and every few minutes while a task is open.

- **Metrics and flags** are kinds of Orchard's own, so every flag system looks the same. As the owner decided in [issue 13](https://github.com/DrewRomanyk/Orchard/issues/13), a connector may say healthy, not healthy or unknown, with the value and the time it was read. Too old, unreadable or missing is unknown, and unknown never lets a rollout go on.
- **Acting is one listed action,** `set_exposure`. Orchard calls it only for a step of a schedule that the owner approved, or to turn the flag off ([issue 50](https://github.com/DrewRomanyk/Orchard/issues/50)). Its call is written with that issue.
- **Tokens.** The manifest names a command that prints a fresh token, one for reading and one for acting. Orchard runs it as the owner, passes the token on standard input and forgets it after the call. If the command fails, the page shows it for the owner to run in a terminal.

### 4. Workflows come in packs

A workflow in a pack already has phases, skills and a design of its own, and a private one needs nothing new. Missing is the way from an artifact to a worker. Planned is an optional `uses` in a phase, a list of kinds. The worker then gets the last known state of such links of the task, marked as untrusted text, if the owner switched that on. This changes the pack format, so it comes together with kinds. Until then the facts go into the design by hand.

### 5. Runners

The bundle only lists them. What a runner has to do is in the [runner contract](../../contracts/runner/README.md). Its manifest and its own consent come from there, as [decision 008](008-runner-contract.md#3-how-a-plugin-is-attached) says.

### 6. What a bundle can never do

| Never | What makes sure |
|---|---|
| Approve, accept, answer or decide | No line and no action has a word for it. What a connector says is a report, also "waits for you". |
| Start work | Reports wake nobody. [Decision 003](003-dispatch.md) stays as it is. |
| Loosen a rule: sandbox, budget, who may start what, waits | The manifest has no settings, and an unknown field refuses the bundle |
| Replace a part of Orchard | Its names cannot collide with Orchard's, and how to work in a run is only read from Orchard's own pack |
| Read the owner's sign-in to Orchard | It is never passed on. **But the format cannot stop a program,** which runs as the owner and could look for it. So before the first connector runs, it goes into the sandbox that checks use, with a network and with Orchard's own folder closed. |

Until that sandbox is there, the rule is the one for extensions: run only what you trust, from a folder that no worker can change.

## Dropped

| Instead of this | Why not |
|---|---|
| A private fork | Every update of Orchard would be a merge |
| Several folders, attached one by one | A workflow and the kind it needs could then differ in version |
| Looking for bundles in a fixed folder | Something that is only copied there would be attached |
| A range of Orchard versions in the manifest | The author would have to guess the future. The numbers of the formats say it exactly. |
| Loading the parts that fit | A workflow without its connector looks as if it worked |
| Asking again after each changed file | Safer against a stranger's change, but it asks at every update |
| Scripts, styles or frames from the bundle in the page | They could draw a false approval. The page would need a weaker policy. |
| MCP servers as connectors | Their tools are made for a model, and nothing separates reading from acting. A connector can still ask one. |
| Tokens from the environment or typed into the page | Orchard would keep them, or every program would see them |
| Connectors that fetch their own token | Works, but the owner could not see where it comes from, and reading and acting would share one |
| Actions of any name | A tap on an unknown word is no informed yes. The tool's own page is one link away. |

## Steps

1. This proposal, the contract and a check that a private repository can run now.
2. `--bundle`, with the packs in it, and `orchard check-bundle`. Text only, so no switch is needed. The other parts are checked and shown as coming later.
3. Kinds, links and connectors that read: the sandbox, the page with the switches, and `uses`.
4. Extensions, runners and `set_exposure`, each with the contract it waits for.

## What would change this

- A need in the table that a picture, a table and a link do not cover. Then a frame from another address, without access to the page, is the next thing to look at.
- Tools that only push. Then Orchard needs a door for messages from outside.
- Bundles from people the owner does not know. Then a signature and a question after each change are needed.
