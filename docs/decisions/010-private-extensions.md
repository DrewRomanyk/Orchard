# 010 · Private extensions

**Proposed on 2026-12-23, shortened on 2026-12-25.** Built is the part for text: a bundle can be attached, and its packs count. How Orchard follows something outside, such as a pull request, a ticket or a flag, stood here too. That is [decision 018](018-artifacts.md) now, and it is built. The format is in [the contract](../../contracts/bundle/README.md), and [a table](../../contracts/bundle/needs.md) helps to compare it with one's own needs.

## Why

Somebody may need things that can never be in this repository: links to internal tools, their own workflows and their own way to run agents. They should keep these in a private repository, attach it to an unchanged Orchard, and update both separately.

## Decision

**One folder, a bundle, with one manifest.** It names its parts, and each part keeps the format that it has without a bundle.

| Part | Today |
|---|---|
| Pack: skills and workflows | Counts as soon as the bundle is attached |
| [Kind of artifact](../../contracts/artifact/README.md) | Works from [a folder of its own](../../kinds/README.md), not yet from a bundle |
| [Runner](../../contracts/runner/README.md) | Works with `--runner <folder>`, not yet from a bundle |
| [Extension](../../contracts/extension/README.md) | Checked in a bundle and never started |

- **Attach.** `orchard serve --bundle <folder>`, as `--packs`. Text counts from then on, because it runs nothing.
- **Attached is not allowed.** No program starts because its folder is there. The owner allows it on the page, and the yes counts for exactly the files that they saw, as for [a kind](018-artifacts.md) and [a runner](008-runner-contract.md#what-the-owner-agrees-to). A bundle will add no second way to say yes.
- **Update.** Each file carries the number of its format, and nothing names a version of Orchard. A bundle with a newer format, an unknown field or parts that do not fit each other is refused as a whole, with one sentence that says what to do. If a format changes, Orchard reads the old one for at least one more release.
- **After a refusal or a removal,** what exists stays. A task has its copy of the workflow.

## What a bundle can never do

| | A pack | A program: kind, runner or extension |
|---|---|---|
| **Runs** | Nothing. But its skills steer agents that have tools, and only the owner can judge them. The page shows each one word for word, with whose words they are. | As the owner, without a closed room |
| **Approve, accept, answer or decide** | Never. A workflow can [suggest that the Lead decides](012-who-decides.md). It counts once the owner confirmed it for a project. | No format has a word for it. What a program says is a report. |
| **Start work in Orchard** | No. A workflow waits for a tap. | No. [Decision 003](003-dispatch.md) says what may start. |
| **Loosen a rule** | No. Its files have no settings, and an unknown field is refused. | A runner can: it puts the sandbox around the agent and says which account pays, and Orchard has only its word. The others cannot. |
| **Pass for a part of Orchard** | Not by the name of a pack or skill. A workflow can still be titled like one of Orchard's, so the page shows the pack beside it. | The page always says whose words it shows |
| **Read the owner's sign-in to Orchard** | Not by itself. The sandbox of an agent closes that folder. | **It could,** because it runs as the owner, and then do all of the above |

So a pack needs the trust that one gives to a text for agents, and a program the trust that one gives to Orchard itself: run only what you trust, from a folder that no worker can change.

## If programs get a closed room

Weighed on 2026-12-23 for programs that get a token, and not built. A room is worth little if the program can still send the token anywhere.

| | A tunnel to named hosts | A gate that asks itself |
|---|---|---|
| How | The program has no network but one door on this computer. Orchard opens a connection there only to a host that the owner read. | The program tells Orchard what to fetch. Orchard adds the token and fetches it. |
| Who has the token | The program, but it can send it only to these hosts | Only Orchard |
| What it still allows | Every page and every action on these hosts | What the token allows on these addresses |
| Works with | Every program that can use a proxy | Only programs written for it, and only sign-ins that Orchard knows |

**Pick: the tunnel,** because the format stays as it is. It is built well only if these fail, on a Mac and on Linux: another host, the same host on another port, an address by number, a name that leads back to this computer, Orchard's own port, a lookup of a name past the door, and another program that uses the door. The trial comes first. The command that gives the token needs a room too, one that closes Orchard's own folder, or `["cat", "<Orchard's key>"]` would hand the program what its room closes.

Until then the page says that the program can reach everything, because a list of hosts that nothing enforces would be a promise that is not true.

## Dropped

| Instead of this | Why not |
|---|---|
| A private fork | Every update of Orchard would be a merge |
| Several folders, attached one by one | A workflow and the kind it needs could then differ in version |
| Looking for bundles in a fixed folder | Something that is only copied there would count at once, because text needs no yes |
| A range of Orchard versions in the manifest | The author would have to guess the future. The numbers of the formats say it exactly. |
| Loading the parts that fit | A workflow without its kind looks as if it worked |
| Going on after a program's files changed | Quieter at each update. But nothing holds a program to what it says about itself, so only its files are left to agree to. |
| MCP servers in place of kinds | Their tools are made for a model, and nothing separates reading from acting. The program of a kind can still ask one. |
| Tokens from the environment or typed into the page | Orchard would keep them, or every program would see them |

## Next

A bundle brings folders of kinds in the format of 018. They take the place of its present `kinds` and `connectors`, whose two formats `orchard check-bundle` still accepts and nothing will ever run. Runners and extensions follow, each with the yes of its own contract.

**What would change this:** bundles from people the owner does not know. Then a signature is needed.
