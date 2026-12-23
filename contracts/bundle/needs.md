# Check your own needs against this

For somebody who wants to use Orchard with private tools and does not know this repository. An agent can fill it in too. The result is a list of gaps.

**What Orchard is.** A program on your own computer, with a page in the browser. You describe a task, approve its design, and an agent such as Claude Code or Codex works on it in a private copy of your repository. Orchard keeps the designs, questions, checks and evidence. It never lets an agent approve or accept anything.

**What this is about.** You keep one private folder, a *bundle*, in a repository of your own. Orchard stays unchanged, and both are updated separately. **Today only the packs of a bundle count,** with `orchard serve --bundle <folder>`. The rest is a proposal.

| Part | What it does | Example |
|---|---|---|
| Pack | Text for agents: skills, and workflows with phases of your own | "Look back at an incident": reconstruct, repair, update the runbook |
| Kind | Describes a thing from your tools, so that Orchard can draw it | An incident with severity, start, timeline and stages |
| Connector | A small program that reads a link and says how it stands. One right to read, another to act. | The state of an incident beside the task about it |
| Extension | A small program that looks at a commit and reports | "This service has no runbook" |
| Runner | Another way to start and follow agents | A shared service that runs agents for a team |

The formats are in the [contract](README.md) and the reasons in [decision 010](../../docs/decisions/010-private-extensions.md).

## How to fill it in

1. Copy this file into your private repository. **Fill it in there, never here.**
2. For each row write how much you need it: must, nice or no. Add rows for what is missing.
3. Under Gap write what would still not work. "None" is a useful answer.
4. Answer the [five questions](#five-questions-that-could-change-the-formats) below the table.
5. Bring back only the gaps and these answers, in general words: "a ticket system without `https`", not its name. This repository may become public.

## The table

| # | Need | Which part covers it | Need it? | Gap |
|---|---|---|---|---|
| 1 | See a ticket or document from our own tool beside a task | Kind and connector | | |
| 2 | See how far something outside is, and what comes next | Stages of a kind | | |
| 3 | Show numbers, tables, formatted text or a picture from our tool | Fields of a kind | | |
| 4 | Show a live chart, a map or a small app of our own | Not covered. A picture, a table or a link instead. | | |
| 5 | Sign in to our tools with a short-lived token | `token.read`: an installed command that prints one | | |
| 6 | Sign in where somebody has to tap or use a security key each time | Partly. You sign in with your own command first, and the token command then prints without asking. | | |
| 7 | Read a tool that has no `https` address, or only a name such as ABC-123 | Not covered. A link has to start with `https://`. | | |
| 8 | Read whether a rollout is healthy from our own metrics | Connector for `metric`. Its fields are not written yet. | | |
| 9 | Let Orchard move our own feature flag by an approved schedule | Connector with `set_exposure`. The call is not written yet. | | |
| 10 | Change something else outside: close a ticket, write a comment, start a deployment | Not covered. You do it in the tool, through the link. | | |
| 11 | Hear at once when something changes outside | Not covered. Orchard asks again from time to time. | | |
| 12 | Start work by itself when something happens outside | Not covered on purpose. A person starts it, except for the cases in [decision 003](../../docs/decisions/003-dispatch.md#who-can-start-work-automatically). | | |
| 13 | A way of working with phases of our own | Workflow in a pack. Works today. | | |
| 14 | Give an agent the facts of a ticket | Planned: a phase names the kinds it uses, and you allow it once. Until then the facts go into the design by hand. | | |
| 15 | Begin a step only when something outside reached a stage | Not covered for kinds of your own | | |
| 16 | Skills that teach agents our own methods | Skill in a pack, one text file each. Works today. | | |
| 17 | Skills with scripts or templates beside the text | Not covered. An agent gets only the text. | | |
| 18 | Give agents our own tools while they work, such as an MCP server | Not covered by a bundle. It depends on the runner and your own setup of the agent tool. | | |
| 19 | Check every change by a rule of our own | A check command in the project's settings works today. An extension in a bundle later. | | |
| 20 | Start agents in our own service, with our own accounts or gateway | Runner. See its [contract](../runner/README.md). A bundle can list one, but Orchard cannot start it yet. | | |
| 21 | Run everything on Linux | Being built, for all of Orchard | | |
| 22 | Use one bundle in a whole team | Each person attaches a copy and allows it on their own computer | | |
| 23 | Enforce a stricter rule for a whole team, such as "never this account" | Not covered. A bundle can set no rule at all. | | |
| 24 | Know before an update whether both still fit | The check in the [contract](README.md#refused) | | |
| 25 | | | | |
| 26 | | | | |

## Five questions that could change the formats

A reviewer expects that many private setups need these. They are not solved, and would be costly to change later, so please answer them first. **Yes, no, or do not know,** and one example in general words.

| # | Question | An example of a yes | Yes or no | Your example |
|---|---|---|---|---|
| A | Does one of your tools need a sign-in that is **not one line of text**? | A certificate, a key that stays in a device, two or three values together, a cookie from the browser, or another token for each address | | |
| B | Should a tool for reviews or deployments **take part in the work**, and not only be shown? | Comments of a review reach the agent. A phase waits until a change request is approved. A rollout goes on or back. | | |
| C | Does a tool need **more than the link** to answer? | "Errors since this commit went out" needs the time and the commit. One address serves many tools, told apart only behind a `?`. | | |
| D | Do you need a rule that is **stricter than Orchard's**, for everybody who uses the bundle? | "What this connector reads never goes to a personal account" | | |
| E | Will people in one team have **different versions of Orchard**, or will one bundle need a part of another? | A new part for a few people stops the whole bundle for all others. Two teams use the same kind of incident. | | |

For each yes, also say whether you could begin without it.

## Questions that help to find gaps

- Which three pages do you open most often while you work on a task? Would a card with a few fields replace the visit?
- Which of your tools give a token to a program that runs on your computer? Which only work in a browser?
- May text from these tools go to the provider of the model? If not, for which ones?
- Where does the agent run today, and who decides that?
- What must be written down for an audit? Who has to read it?
