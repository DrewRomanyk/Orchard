# 010 · Private extensions

**Proposed on 2026-12-23.** Built are steps 1 and 2 [below](#steps): a bundle can be attached, and its packs count. A review by a different model found that this is enough for text, and that [three things](#before-the-first-connector-runs) have to be settled before a program of a bundle runs. The rest also waits for the list of gaps from a private setup. **[Decision 018](018-artifacts.md) replaces what stands here about kinds and connectors.** Both are one folder now with a description and a program, and it is built for a folder of its own, not yet as a part of a bundle. What follows about them shows which ways were weighed. The formats are in [the contract](../../contracts/bundle/README.md), and [a table](../../contracts/bundle/needs.md) helps to compare them with one's own needs.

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
- **Allow.** Attached is not allowed. No program of a bundle starts before the owner allowed it once on the page. The page shows for each program: its command, what it reads, [which hosts it can reach](#which-addresses-a-connector-reaches), what it can change, and the exact command that gives its token. Reading and acting are two switches. A third says whether agents may get what was read, because it then goes to the provider of the model. It is off at first.
- **Ask again** when any of these lines changes, and show before and after. Changed code behind the same lines does not ask. It came with the owner's own `git pull`, and asking at each one would teach them to tap without reading. This holds only as long as Orchard enforces those lines. Without the tunnel below, changed code of a connector that gets a token asks again.
- **Update.** Each file carries the number of its format, and nothing names a version of Orchard. A bundle with a newer format, an unknown field or parts that do not fit each other is refused as a whole, with one sentence that says what to do. If a format changes, Orchard reads the old one for at least one more release.
- **After a refusal or a removal,** what exists stays. A task has its copy of the workflow, as today. An artifact keeps its last state together with the description of its kind, so Orchard can still draw it and says how old it is.

### 2. Kinds are descriptions, and Orchard draws them

A kind has a name, one of Orchard's 58 icons, optional stages and up to 24 typed fields. The connector gives the values. The page's security policy forbids foreign scripts, and this way it can stay as it is.

**This cannot show** anything to click or fill in, live or interactive charts, maps, embedded pages, or colors and a layout of its own. For these there is a picture that the connector made, a table or a link to the tool.

### 3. Connectors read, and maybe act

A connector is a small program, run like an extension: JSON lines, a time limit, nothing inherited, all results or none. It says which addresses it knows. When the owner pastes such a link, Orchard asks it for title, stage, state, what comes next and the fields. Orchard decides when to ask: when the link is opened, and every few minutes while a task is open.

- **Metrics and flags** are kinds of Orchard's own, so every flag system looks the same. As the owner decided in [issue 13](https://github.com/DrewRomanyk/Orchard/issues/13), a connector may say healthy, not healthy or unknown, with the value and the time it was read. Too old, unreadable or missing is unknown, and unknown never lets a rollout go on.
- **Acting is one listed action,** `set_exposure`. Orchard calls it only for a step of a schedule that the owner approved, or to turn the flag off ([issue 50](https://github.com/DrewRomanyk/Orchard/issues/50)). Its call is written with that issue.
- **Tokens.** The manifest names a command that prints a fresh token, one for reading and one for acting. Orchard runs it [apart from the connector](#the-command-that-gives-a-token), passes the token on standard input and forgets it after the call. If the command fails, the page shows it for the owner to run in a terminal.

### 4. Workflows come in packs

A workflow in a pack already has phases, skills and a design of its own, and a private one needs nothing new. Missing is the way from an artifact to a worker. Planned is an optional `uses` in a phase, a list of kinds. The worker then gets the last known state of such links of the task, marked as untrusted text, if the owner switched that on. This changes the pack format, so it comes together with kinds. Until then the facts go into the design by hand.

### 5. Runners

The bundle only lists them. Orchard reads their manifest and says that they come later. What a runner has to do is in the [runner contract](../../contracts/runner/README.md). Its manifest and its own consent come from there, as [decision 008](008-runner-contract.md#3-how-a-plugin-is-attached) says.

### 6. What a bundle can never do

It depends on the part. A kind is only a description and can do none of this.

| | Pack | Connector | Extension | Runner |
|---|---|---|---|---|
| **Runs a program** | No. But its skills steer agents that have tools, and only the owner can judge them. The page shows each one word for word, with whose words they are. | Yes, in a sandbox. Not built. | Yes. As the owner, until it goes into the same sandbox. | Yes, as the owner, and it starts the agents |
| **Approve, accept, answer or decide** | Never. A workflow can [suggest that the Lead decides](012-who-decides.md). It counts once the owner confirmed it for a project. | No line has a word for it. What it says is a report, also "waits for you". | Not by what it reports | Not by its contract. It could speak as its agent, because it knows where that run's token is, or change an answer that it passes on. |
| **Start work in Orchard** | No. A workflow waits for a tap. | No. Reports wake nobody, as in [decision 003](003-dispatch.md). | No. The same. | Only what Orchard asks for. Nothing stops its program from starting an agent on its own, outside of Orchard. |
| **Loosen a rule** | No. Its files have no settings, and an unknown field is refused. | No. The same. | No. The same. | **Yes.** It puts the sandbox around the agent and says which account pays. Orchard has only its word. |
| **Pass for a part of Orchard** | Not by the name of a pack or skill, and in a brief each skill says its pack. A workflow can still be titled like one of Orchard's, so the page has to show the pack beside it. | It can claim `pull_request` for a public host. The page shows which bundle answers. | Not by its name in a bundle | It says itself what it is |
| **Read the owner's sign-in to Orchard** | Not by itself. The sandbox of an agent is told to close that folder. | No, once the sandbox closes that folder for it and for its token command | Could, until it is in the sandbox | Could. It runs as the owner. |

Where the last line says "could", the program could use that sign-in for everything above it too. So a pack needs the trust that one gives to a text for agents, and a runner the trust that one gives to Orchard itself. Until the sandbox is there, the rule for every program is the one for extensions: run only what you trust, from a folder that no worker can change.

## Before the first connector runs

Proposed answers to the review. Nothing of this is built.

### The command that gives a token

The sandbox of the connector is worth little if its token command stays outside of it. `["cat", "<Orchard's key>"]` would hand the connector what the sandbox closes. So:

1. **No program of the bundle.** The command starts with the name of an installed one. The format already refuses everything else.
2. **The owner allows this exact command,** all of its words, together with the real path of the program that was found. If one of them changes, Orchard asks again. So another program of the same name earlier in `PATH` does not run unseen.
3. **It cannot read Orchard's own folder.** It runs in a sandbox that closes this one folder and leaves the rest, because a sign-in needs the owner's home, keychain and network.

**What remains.** It can still read every other file of the owner, so `["cat", "<another secret>"]` is stopped only by the owner reading the line. And a program that is already running, such as a password manager, answers from outside of the sandbox. The page has to say: "This command runs with your rights. What it prints goes to the connector."

### Which addresses a connector reaches

`reads` says which links a connector answers for. It holds no connector to them, and code that changed could send the token anywhere. Two ways to close this, and one to be honest about it:

| | A tunnel to named hosts | A gate that asks itself | No gate |
|---|---|---|---|
| How | The connector has no network but one door on this computer. Orchard opens a connection there only to a host in `reads`. | The connector tells Orchard what to fetch. Orchard adds the token and fetches it. | The connector has the whole network |
| Who has the token | The connector, but it can send it only to these hosts | Only Orchard | The connector, and it can send it anywhere |
| What it still allows | Every page and every action on these hosts. Orchard sees the host, not the page. | What the token allows on the addresses in `reads` | Everything |
| Works with | Every program that can use a proxy | Only connectors written for it, and only sign-ins that Orchard knows | Everything |
| Cost | **Medium.** A small proxy in the Host with a secret for each reading, names looked up by Orchard, one open port in the sandbox. No new package. It has to pass through a proxy that the network demands. | **Large.** All of the tunnel, a client for encrypted connections (a new package), the system's own certificates, redirects, another request format | **Small.** Words on the page |

**Pick: the tunnel.** It closes the hole without changing the format, and the second way can still come later for those who need it. `reads` then also is the list of hosts, and the page says "reaches", not only "reads".

**It is built well only if these fail, on a Mac and on Linux:** another host, the same host on another port, an address by number, a name that leads back to this computer, another port on this computer such as Orchard's own, a lookup of a name past the door, and another program that uses the door. macOS cannot tell all of these apart without a trial, and the sandbox for Linux is not there yet. So the trial comes first.

**If the trial fails,** there is no gate and the page says so, in place of the list of hosts: "This code gets your token for these tools. It can reach any address and could send it there. Allow it only if you trust whoever can change this folder." Then every change of its code asks again.

In both cases Orchard also looks for the token in what the connector prints to its log, not only in its lines. It cannot find one that was changed first or drawn into a picture.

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
| Token commands that the bundle brings | Would run code of the bundle outside of the sandbox |
| Saying "reads from these addresses" while nothing enforces it | The owner would allow something that is not true |
| Tokens from the environment or typed into the page | Orchard would keep them, or every program would see them |
| Connectors that fetch their own token | Works, but the owner could not see where it comes from, and reading and acting would share one |
| Actions of any name | A tap on an unknown word is no informed yes. The tool's own page is one link away. |

## Steps

1. This proposal, the contract and a check that a private repository can run now.
2. `--bundle`, with the packs in it, and `orchard check-bundle`. Text only, so no switch is needed. The other parts are checked and shown as coming later.
3. Kinds, links and connectors that read. First a trial of the sandbox with the tunnel and of the token command, then the page with the switches, and `uses`.
4. Extensions, runners and `set_exposure`, each with the contract it waits for.

## What would change this

- A need in the table that a picture, a table and a link do not cover. Then a frame from another address, without access to the page, is the next thing to look at.
- Tools that only push. Then Orchard needs a door for messages from outside.
- Bundles from people the owner does not know. Then a signature and a question after each change are needed.
