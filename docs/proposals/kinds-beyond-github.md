# What a kind needs beyond GitHub

A plan for one medium change to the [contract of a kind](../../contracts/artifact/README.md), out of twelve gaps that Jira ([#540](https://github.com/DrewRomanyk/Orchard/pull/540)) and Slack ([#541](https://github.com/DrewRomanyk/Orchard/pull/541)) showed. Every new field is optional, and without it all stays as today. Whoever builds the last step moves what lasts into the contract and [018](../decisions/018-artifacts.md), and deletes this page.

| | Gap | When the owner notices | Build | Size |
|---|---|---|---|---|
| 3 | The account is only a text to read | They say yes as Kim, the sign-in changes, and Lee comments | **Now** | medium |
| 2 | One token per kind | With a second Jira: only the first token is hidden in logs | **Now** | medium |
| 4 | “Only the owner” cannot be said | They allow `call` by a rule, and it never acts | **Now** | small |
| 6 | A description is an entry like any other | An agent answers a long ticket and never got its description | **Now** | small |
| 5 | A server's limit counts for one artifact | 30 tickets run into the same limit | **Now** | small |
| 1 | Choices that come with the reading | They have to type a ticket's next state exactly | **Now** for texts, people later | small |
| 10 | A panel does not hear what is new | They search in it for what the page marks | **Now** | small |
| 9 | An edited text has one author | A rule trusts Kim, but Lee changed Kim's words | **Now**, a sentence and a repair | small |
| 8 | The source writes an own text differently | “New” at their own comment | **Later:** a mistake would let words of others pass as theirs | |
| 11 | `find` hears no settings | Never, since `tokens` names the servers | **Later** | |
| 12 | Create only comes from a commit | They want a ticket out of a finding | **Later:** choosing a place and finding duplicates is a behavior of its own | |
| 7 | An own step looks like news | “New” for what they did | **Never:** the kind knows its mark and gives the step a sort without an event | |

## The fields

**3. `account` in a reading:** who would act, as an ID with its server like `by.id`. `actsAs` stays the name to read.

```json
{ "account": "github.com/583231", "actsAs": "kim" }
```

- The owner's yes carries the account on screen. If the last look has another one, the yes is outdated.
- `act` and `did_it` get `account`. The program compares it with the token that it writes with. If they differ, it says `refused`, or `unsure` for `did_it`.
- Rules count for one account per kind and server, and the first one counts by itself. With another one, or none where one was, no rule acts and agents only prepare drafts, until the owner taps “Lee may act here too”. The tap replaces Kim. If Kim is back before it, all counts again.

**2. `tokens` in `kind.json`,** in place of `token`. The command prints a line per server: server, token, then words that are no secret.

```json
{ "tokens": ["orchard-jira-sign-in"] }
```

- The line `acme.atlassian.net <token> kim@acme.example` reaches the program in `ORCHARD_TOKENS` as `[{"server":"acme.atlassian.net","token":"…","more":["kim@acme.example"]}]`.
- Orchard hides **each** token in answers and logs. If one line is wrong or a server comes twice, none is used. The reason names the line's number, never its words. A sign-in made out of a token stays the program's duty.
- A recorded case names its servers with the same key and gets made-up tokens, so Jira's stand-in for `node` can go.

**4. `onlyOwner` at an action or an optional input:** `{ "name": "call", "onlyOwner": true }`.

- No rule and no override allows it, and the Host checks again when it acts. A proposal of an agent waits as a draft, also if it only fills in such an input. An older rule for it rests, and Settings say why. A stand-in is only for the owner if one of the two actions is.

**6. `lasting` at a sort of entry:** `{ "name": "description", "title": "Description", "lasting": true }`.

- It may be there although older entries are missing, and it says nothing about gaps. It stands first on the page and for an agent, with room for 8,000 characters in place of 3,000. A change of it is still news.

**1. `valuesFrom` at a `text`,** naming a text field with commas: `{ "name": "to", "title": "New state", "type": "text", "valuesFrom": "moves" }`.

- The page offers the values and “Something else…”. They allow nothing, and the program still refuses. The kind leaves out a value that has a comma.

**5. `notBefore`, no new field:** it counts for all artifacts of the kind whose `place` has the same first part, before the first `/`. Without a place it counts for one artifact. “Look now” still tries.

**10. `new` in a panel's `news`:** `{ "id": 7, "entry": "c-31", "new": true }`, the same mark that the page has.

**9. `by`, one sentence:** it is whoever wrote the words that are there now, so the last editor.

**The pull request kind** gains from 3 (a `gh auth switch` before the yes is noticed), 4 (`despite` of `merge`, so no rule merges past a failed check), 6 (agents get the description), 5 (github.com's limit no longer stops a company's server), 9 (today an edited comment counts as its first author's) and 10. It keeps `token` and asks `gh` itself for other servers, because one call for all of them would wait for the slowest. From 1 it gains nothing.

## Who owns what

| Files | What |
|---|---|
| `contracts/artifact/` | Schemas, `refused.json`, README, `additions.md` |
| `core`: `artifact.rs`, `effective.rs` | `onlyOwner`, whether an account counts, no gap for `lasting` |
| `packs`: `kind.rs`, `check.rs` | Reading the fields, `account` in questions, `tokens` in cases |
| `host`: `by_use/token.rs`, `tokens.rs`, `orchard/acting.rs`, `artifacts.rs`, `agents_outside.rs` | Hiding each token, refusing another account, the description first |
| `store`: `artifacts.rs`, `artifact_actions.rs`, `action_rules.rs`, `overrides.rs` | The account, the tap and the wait per server. The write that begins an action checks account and `onlyOwner` again |
| `web`: `ActOn.tsx`, `Artifact.tsx`, `KindInputs.tsx`, `panel.ts` | The account as a fact of the tap, “Only you”, choices, `new` |

**Data,** with the next free number after Create's 44 and 45: a column `account` at `artifacts` and at `artifact_actions` (a crash must not lose it), and a table `kind_accounts` with one account per space, kind and server. The first reading after the update fills it, and nobody is asked.

**Order,** after #534, #533, #540 and #541. `create` stays as #533 has it. Each step is complete with its tests and with the kinds that use it:

1. The account (3), in all three kinds.
2. The tokens (2), in Jira and Slack.
3. Only the owner (4). Slack drops its field `calls_without_you`, which is never true.
4. 6, 5, 1, 10 and 9, each alone.

## What has to be tested

1. **No:** a yes for Kim acts after a look that found Lee.
2. **No:** the sign-in changes after the last look, and something is written.
3. **No:** a rule acts for Lee, at a known artifact or a new one. After the tap it does, and also for Kim if Kim is back before it.
4. **No:** the tap for Lee counts although Max is signed in now.
5. **No:** after a crash `did_it` runs as Lee and takes Kim's action as proved, or it is sent again.
6. **No:** rules act where a reading no longer names its account.
7. **No:** the second token appears in an answer, a reason or a log.
8. **No:** a wrong line, a server twice, or `token` beside `tokens` is accepted, or a message has words of a line.
9. **No:** a rule, an override or an agent sends an `onlyOwner` action, directly or through a stand-in. The agent's draft can be sent by the owner.
10. **No:** a rule merges with `despite`. Without it the rule merges as before.
11. **No:** `onlyOwner` at an input that is not optional.
12. An old rule for an action that is now `onlyOwner` rests and is not deleted.
13. One server has a limit. Its artifacts wait, and those of other servers and kinds are read.
14. An agent gets the description of a ticket with 300 entries first.
15. **No:** a description hides a real gap in the entries.
16. **No:** a rule that trusts Kim takes a GitHub comment of Kim that Lee edited.
17. The page offers `moves`. **No:** a typed state that does not exist is taken, or `valuesFrom` names no text field.
18. The panel marks as new what the page marks.
19. Data of the version before opens. A kind without new fields gets the same questions and environment, byte for byte.

## Decisions

| # | Picked | Instead of |
|---|---|---|
| 260 | The yes is bound to an account's ID | Its name, which can change |
| 261 | With another account rules rest until one tap per kind and server | Going on, and only telling the owner |
| 262 | The program checks the account last, with the token that it writes with | Only the Host, which knows just the last look |
| 263 | One command prints a line per server | A command per server, written into the kind by each owner |
| 264 | One wrong line stops all tokens | Using the rest, so that a server is silently missing |
| 265 | The owner cannot lift `onlyOwner`, only copy the kind and change it | An override, which makes it a mere default |
| 266 | The program does not hear who sent it | A field `sentBy`, and with it a second place that decides |
| 267 | Choices come from a text with commas | A list with IDs and titles, which only people need |
| 268 | A limit counts for the kind and the server | A field for how far it reaches |
| 269 | A description is a `lasting` entry | A text of its own, with its own history and marks |
| 270 | People to choose from come later, and until then the owner types | A search for up to a thousand people at each look |
