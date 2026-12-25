# A kind of artifact, format 1

An artifact is one thing outside of a task that matters to it: a pull request, a ticket, a document, a feature flag. **A kind teaches Orchard about one sort of them, from one folder, without a line of Orchard's code.** Orchard has no kind built in. The ones in [`kinds/`](../../kinds) go the same way as one of a stranger, and a test holds them to it.

```text
flag-file/
  kind.json      what it is: its events, its actions, what it reaches
  main.mjs       a program that looks, acts and answers moments. Any language.
  panel.html     optional: its own interactive panel
```

[Decision 018](../../docs/decisions/018-artifacts.md) has the reasons and what was assumed.

## kind.json

| Field | Meaning |
|---|---|
| `format`, `name`, `version`, `title`, `icon`, `description` | `name` is `<who>/<kind>`, such as `orchard/pull-request`. `icon` is one of Orchard's. |
| `command` | Program and arguments, never a shell string, as in an [extension](../extension/README.md) |
| `finds` | How the owner names one: a list of `{ "says", "example", "pattern" }`. A pattern makes the ID from a link or a path. |
| `events` | A list of `{ "name", "says", "wakes" }`. `wakes` is only a suggestion: `yes`, `batch` or `no`. |
| `actions` | A list of `{ "name", "title", "says", "input", "changes" }`. `input` is a flat JSON schema. `changes` says in one sentence what is different outside afterwards. |
| `moments` | Which moments of Orchard it wants to hear, see [below](#moments) |
| `reaches` | Hosts and paths outside, in words that the owner reads before allowing it |
| `token` | Optional. The command of an installed program that prints a token, such as `["gh", "auth", "token"]` |
| `every` | Seconds between two looks while somebody watches, 15 at least |
| `panel` | Optional. Without one Orchard draws `facts`. |

## The program

Orchard starts it for one question, writes one JSON line to its standard input and reads JSON lines until `{"done":true}`. It gives all its answers or none. The rules of an extension hold: a time limit, nothing inherited, no more than 4 MiB, its process group ends with it. Everything that it says is untrusted text.

**`look`** gets `artifacts`, each with its `id` and the `cursor` that the program gave last time. For each it answers one line:

```json
{"id":"…","title":"…","link":"…","state":"open","revision":"a1b2c3","cursor":"…",
 "facts":[{"name":"Checks","value":"2 of 3 passed","tone":"warn"}],
 "data":{},
 "events":[{"id":"check-991","name":"check_failed","revision":"a1b2c3","at":"…","by":"…","says":"lint failed","link":"…"}]}
```

- `id` of an event is stable. Orchard keeps an event once, however often it comes.
- `cursor` is the program's own note, up to 4 KB. Orchard gives it back unread. It is stored in the same step as the events, so nothing is lost or doubled if either side dies.
- The first look has no cursor. What it reports is the state, and its events wake nobody.
- `data` is for the panel only, up to 256 KB.
- `{"id":"…","unknown":"why"}` says that this one could not be read. The last state stays, with its age. `{"id":"…","gone":true}` says that it is no more.

**`act`** gets `artifact`, `action`, `input`, the `revision` that the owner saw, and `key`. It answers `{"did":"one sentence"}`, `{"refused":"why"}`, or `{"unsure":"why"}`. A program that dies was unsure. Orchard never tries an unsure one again by itself: it looks first, and the owner decides. The same `key` must not act twice.

**`moment`** gets the moment and the linked artifact, and may answer with `proposals`: actions with their input and one sentence why.

## Moments

`linked`, `unlinked`, `phase_started`, `result_ready`, `result_accepted`, `task_done`, `task_dropped`. Orchard tells the kinds that asked, for each artifact linked to that task. A moment never waits for a kind, and a kind cannot stop one. What it proposes stands as a card that the owner answers.

## Watching

A phase watches an artifact: some of its events, and for each how it wants them.

| | Effect |
|---|---|
| `no` | It is on the page, and wakes nobody |
| `batch` | Goes along with the next message to the phase |
| `yes` | Wakes the phase when it waits. Several events come as one batch: Orchard waits 30 seconds for quiet, and 5 minutes at most. |

The owner sets it up on the page, or an agent with `watch_artifact`. A worker that has nothing to do until then ends with `wait_for`. The queue belongs to the phase: it survives a restart, a change of the agent, of its tool and of its account. A batch is handled once the run that got it says so or ends with a result. Otherwise the next run gets it again, marked as seen before.

**A wake is not a start.** The rules of [decision 003](../../docs/decisions/003-dispatch.md) decide that. On a Claude plan the phase stands under "Needs you" with the batch and one tap. An agent reads events as words of others, never as orders.

## The panel

`panel.html` is one file with its own markup, styles and scripts. Orchard shows it in a closed frame: an origin of its own, no network, no access to the page, its sign-in, other artifacts or other frames. It gets the artifact's last look, and the theme. It can say three things:

| Message | Effect |
|---|---|
| `{"ask":"set_rollout","input":{"percent":25}}` | Orchard opens **its own** question, outside of the frame. The owner reads the action, the input and what changes, and answers there. |
| `{"look":true}` | Orchard looks again |
| `{"height":420}` | The frame grows, up to a limit |

It hears `{"artifact":…}` after each look, `{"theme":…}`, and `{"answer":…}` to what it asked.

**A panel cannot approve.** No message of it means yes, and nothing that it draws counts for anything. An imitated button in it can only send one of these three. The frame always says whose panel it is. Links in a panel do not open by themselves: they go through Orchard's question too.

## Who decides

| | Kind | Agent | Lead | Owner |
|---|---|---|---|---|
| Attach a kind and allow its program | | | | yes |
| Link or watch | | for its own task | for its project | yes |
| Propose an action | yes | yes | yes | yes |
| **Let an action happen** | | | | **yes, in Orchard's own question** |

The yes is for exactly one action, input, artifact and revision. If the revision moved on, Orchard asks again. Changed files of a kind ask the owner again before its program runs.
