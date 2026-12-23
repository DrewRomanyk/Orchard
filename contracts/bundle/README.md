# Bundle, format 1

A bundle is a folder that adds things to Orchard from outside its repository. It holds what a private setup needs and cannot publish. Proposed. **Orchard does not load one yet.** [Decision 010](../../docs/decisions/010-private-extensions.md) has the reasons, and [Check your own needs](needs.md) is a table to fill in. The [example](example/bundle.json) is fictional.

```text
example/
  bundle.json                                 what the bundle contains
  packs/example-tools-incidents/              a pack: skills and workflows
  extensions/runbook-check/                   an extension: a program that reports
  kinds/incident.json                         a kind of artifact, as a description
  connectors/incident-desk/                   a connector: a program that reads links
  runners/                                    later, when the Host can start one
```

**[bundle.json](bundle.schema.json)** has `format` (1), `name`, `version`, `description`, and up to five lists: `packs`, `extensions`, `kinds`, `connectors`, `runners`. A list that is left out is empty. Only what is listed is loaded, so the folder can also hold a README, tests or anything else.

| Part | Format | Runs as a program |
|---|---|---|
| Pack | [Pack](../pack/README.md), unchanged | No |
| Extension | [Extension](../extension/README.md), unchanged | Yes |
| Kind | [Below](#a-kind) | No |
| Connector | [Below](#a-connector) | Yes |
| Runner | [Runner](../runner/README.md). Its manifest is `runner.json`. The Host cannot start one yet, so a bundle that lists one is refused. | Yes |

**Names.** The bundle's name has at least two words, such as `example-tools`. Orchard's own packs have one word. So a newer Orchard can never take a name that a bundle uses. A pack in the bundle is named like the bundle or starts with its name and a hyphen. A kind is written with its bundle, `example-tools/incident`.

## A kind

[`kinds/<name>.json`](kind.schema.json) describes one kind of artifact, and Orchard draws it. It has a `name`, a `description`, an `icon` from Orchard's own set, and `fields` in the order in which they are shown. `stages` is optional: what such a thing goes through, in order. `card` names up to three fields for the short form beside a task.

| Type | Value | Shown as |
|---|---|---|
| `text` | One line, up to 500 characters | Text |
| `number`, with an optional `unit` | A number | Number and unit |
| `yes_no` | `true` or `false` | Yes or No |
| `time` | `2026-03-02T09:14:00Z`, always in UTC | In the owner's time zone and clock |
| `choice`, with `options` | One of the options | A small label |
| `link` | An `https` address, without a name before the host | A link that shows its host |
| `markdown` | Up to 20,000 characters | Formatted text. Links and images in it stay text, as in a design. |
| `table`, with `columns` | Up to 200 rows. A column is a text, number, yes_no, time or link. | A table |
| `image` | `{"file": "chart.png", "says": "Errors since Monday"}`, a PNG, JPEG or WebP that the connector wrote into its working folder | The picture, served by Orchard, with these words for those who cannot see it |

## A connector

[`connector.json`](connector.schema.json) has `format`, `name`, `version`, `description`, `command` and `timeLimitSeconds`, with the rules of an [extension](../extension/README.md), and

| Field | Meaning |
|---|---|
| `reads` | Pairs of a `kind` and the `links` it knows, as the start of an address. Orchard has kinds of its own: `pull_request`, `feature_flag` and `metric`. Their fields are not written yet. |
| `acts` | What it can change outside. Empty means nothing. The only action is `set_exposure`, for a flag. |
| `token` | Optional. `read` and `act` each hold a command that prints a fresh token. |

**One reading.** Orchard starts the program as it starts an extension: a folder and an environment of Orchard's choice, and nothing inherited.

1. If there is a `token.read`, Orchard runs it as the owner and takes what it prints. The token is in memory for this one call. It is never stored, logged or shown.
2. Orchard writes one [request](read.schema.json) to standard input, with the token and the links to read.
3. The program writes [one line](seen.schema.json) for each link, then `{"done":true}`, and exits with 0.

| A line says | When |
|---|---|
| `title`, `fields`, and maybe `stage`, `state` and `next` | It was read. A field that is left out is shown as unknown. `state` is `running`, `done`, `failed`, `waits_for_others` or `waits_for_owner`. `next` is one sentence. |
| `unknown`, with a reason | This one could not be read, for example because access is missing |
| `gone` | It does not exist any more |

A reading gives all its lines or none. If the program fails, runs out of time, leaves a link out or prints the token, nothing of it counts. The page then keeps the last known state, with its time and the reason. Everything it prints is untrusted text.

The call for `set_exposure` is not written yet. It comes with the rollout in [issue 50](https://github.com/DrewRomanyk/Orchard/issues/50). A connector that only reads never needs it.

## Refused

A bundle fits as a whole or not at all, and Orchard says why in one sentence. The format is looked at first, so a newer bundle is called newer and not broken:

> bundle.json has format 2, and this Orchard reads format 1. Update Orchard, or go back to an older version of the bundle.

[refused.json](refused.json) lists what must be refused, by a schema or by a [rule](../../scripts/bundle_rules.py) about how the files fit each other. To check a bundle of your own, today and later in its own tests, run this in Orchard's folder:

```sh
mise exec -- uv run --python 3.13.12 scripts/bundle_rules.py path/to/your/bundle
```

It does not look at the text of skills and designs, or at links on the disk. The [loader for packs](../../crates/packs/src/pack.rs) does that. It runs no program.
