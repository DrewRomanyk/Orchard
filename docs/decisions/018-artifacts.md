# 018 · Artifacts and their kinds

**Decided on 2026-12-25.** The format is in [the contract](../../contracts/artifact/README.md). This has the reasons. It replaced the subscriptions of [decision 002](002-artifacts.md), and the kinds and connectors of [decision 010](010-private-extensions.md).

## Why

Work rests on things outside: a pull request, a feature flag, a document. Orchard has to show them, tell the right agent when something matters, and act on them once the owner allows it. Somebody who has another such thing must be able to add it in one folder, without a change in Orchard. The proof is two kinds that have nothing in common, pull requests and a flag in a file, over the same contract.

## Decision

**A kind is a folder with a description and a program.** Orchard asks one question, the program answers and ends. It keeps no notes, holds no state of Orchard's and decides nothing.

**A look says what is so now, and Orchard finds what is new.** Before, a program reported events and kept a cursor. Then each program had to get right what is hard: an event that two sources number the same, an event that comes while somebody reads, a crash between two writes, a cursor that is too old. Now there is one comparison, in one transaction with storing the reading, for all kinds.

| | Events and a cursor | Readings |
|---|---|---|
| Crash in the middle | Lost or doubled events | The next look finds the same difference |
| Two events with one ID | One is lost | There are none |
| Reading and watching at once | Needs an order between two sources | One numbered row of readings |
| Something was on and off again between two looks | Seen, if the source keeps it | **Not seen.** An entry stays, so a kind can make it one |
| A very busy artifact | Pages without end | The newest entries, and an open word that some may be missing |

The fourth row is the price. For work that waits for a state to change it is the right one.

**Orchard draws and records each approval itself.** No kind, panel, agent or text can give one. A yes is for one artifact, action, input and version, with these files of the kind, and it is stored before the program runs.

**An installed program is trusted, and what it says is not.** It runs with the owner's rights, also while it only looks. Orchard cannot see what it really does and says so where the owner allows it. That yes counts for exactly the files that were there. Orchard compares them before it fetches a token and again right before each start, so a call that waited does not run on an old look. It is a look and no lock, and it is made for a copy of Orchard’s own too: whoever can write into the folder can already run programs as the owner. What no look would notice cannot be the program: `.git` is refused, and `.DS_Store` cannot be named. The Finder writes that one whenever somebody opens the folder, so to count it would ask for a new yes for nothing. What the program says is text of others: only closed fields pass to an agent as facts.

## A panel of its own

Fields and entries are enough to decide, but not to understand a stack of pull requests or a rollout. So a kind can bring a page of its own. Before, foreign markup was refused altogether, because it could draw a false approval. It still can, and these make that worth nothing:

- **Its channel has no word for yes.** It can only suggest an action. Orchard then opens its own question outside of the frame.
- **The frame has an origin of its own and no network,** and it gets one artifact. It cannot name another.
- **Orchard's words stand around it:** whose panel it is, the fields, and every decision. Nothing there moves because of the panel, so no tap lands on something else.

The price is a border that a panel cannot cross even where it would be nice, and [what Safari does not close](../../contracts/artifact/README.md#what-the-frame-cannot-close).

## Who may trigger an action

The owner chooses for each project and action: only me, the Lead, the worker of the task, or by itself under conditions. The words are those of [decision 012](012-who-decides.md), the two do not share a table: accepting a result is about a commit of Orchard's, and this is about something outside.

- **Nothing is special about a merge.** It is one action of one kind. A path of its own would be code that knows GitHub.
- **A rule compares closed fields only.** A text could be written by anybody.
- **A rule rests on the fields that it names and not on the version.** Two switches in one file share a version. If each new version were a reason, somebody who edits one switch would move the other. A kind cannot repair that, because its version has to protect the whole file.
- **A rule counts only for links that the owner made or confirmed.** Otherwise a comment could talk an agent into linking somebody else's pull request, and the rule would merge it.
- **What happens by itself goes on after the result is accepted.** “Merge when it is ready” is most useful exactly then. The Lead and the worker are through with the task, so their right ends there. Nobody acts for a dropped task, a complete initiative or an ended link.
- **The same thing is done twice only on purpose.** Two yeses to one screen, or a tap and a rule, would write a comment twice, and no version of the source protects from that. So what was done is a reading too, and a yes names the one that it saw.
- **Nothing changes between the look and the action through Orchard.** Both are one turn at the artifact, and the action names that look. A look that was cut off is none.
- **Ten in a row without the owner** is the end, counted and not looked up by time, because a clock can go back, so two programs cannot answer each other for ever.
- **Orchard is no wall.** An agent with a sign-in of its own can act past it. The page says so.

## Waiting

An agent that has nothing to do ends its run and says which news it waits for, by the number of the reading that it saw. The end of a wait is one more reason to start for [decision 003](003-dispatch.md), and no permission. It never starts an agent on a Claude plan.

A wait always ends: with news, after its deadline, or because nobody can look any more. The page says which it was.

## An action that nobody is sure about

A program can die after it merged and before it said so. Orchard then says `unsure` and never tries again by itself. A kind can offer a question that proves whether it happened. Without proof the owner looks and decides. A second try names the risk of doing it twice.

## What it does not do

- **No webhooks.** Orchard is no public address. It looks every minute or so while a task is open, and at once when somebody asks.
- **No kind runs somewhere else.** A closed room for programs like [the one for agents](006-who-runs-agents.md) would be worth more than each promise here. It is not built.
- **No list of kinds to install from.** The owner names a folder, and Orchard copies it. It is a copy because agents write in the folder of a kind that somebody works on. An update waits as a second copy, and only the yes in the database says which one runs. So a crash never leaves half of an update in force.
- **A moment is no gate.** A kind hears that a result is ready and can propose something. It cannot hold it up. What has to be true before a result counts is a [check](007-checks-and-releases.md).
