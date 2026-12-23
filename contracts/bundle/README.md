# Bundle, format 1

A bundle is a folder that adds things to Orchard from outside its repository. It holds what a private setup needs and cannot publish. `orchard serve --bundle <folder>` attaches one, and several if repeated. **So far only its packs count. Orchard checks the other parts, says that they come later and starts none of the programs.** The formats stay a proposal until a private setup has compared them with its needs. [Decision 010](../../docs/decisions/010-private-extensions.md) has the reasons, and [What would you need](needs.md) is a page to fill in, complete in itself. The [example](example/bundle.json) is fictional.

```text
example/
  bundle.json                                 what the bundle contains
  packs/example-tools-incidents/              a pack: skills and workflows
  extensions/runbook-check/                   an extension: a program that reports
  kinds/incident.json                         a kind of artifact, as a description
  connectors/incident-desk/                   a connector: a program that reads links
  runners/                                    a runner, such as the fake of its contract. Not in the example.
```

**[bundle.json](bundle.schema.json)** has `format` (1), `name`, `version`, `description`, and up to five lists: `packs`, `extensions`, `kinds`, `connectors`, `runners`. A list that is left out is empty. Only what is listed is loaded, so the folder can also hold a README, tests or anything else.

| Part | Format | Runs as a program |
|---|---|---|
| Pack | [Pack](../pack/README.md), unchanged | No |
| Extension | [Extension](../extension/README.md), unchanged | Yes |
| Kind | [Below](#a-kind) | No |
| Connector | [Below](#a-connector) | Yes |
| Runner | [Runner](../runner/README.md). Its manifest is `runner.json`. The Host cannot start one yet. | Yes |

**Names.** The bundle's name has at least two words, such as `example-tools`. Orchard's own packs have one word. So a newer Orchard can never take a name that a bundle uses. A pack in the bundle is named like the bundle or starts with its name and a hyphen. A kind is written with its bundle, `example-tools/incident`. A skill cannot be called like one of Orchard's own, such as `work-on-orchard`. Names on the disk count with their capitals, also on a Mac, because the same bundle has to fit on Linux.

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
| `reads` | Pairs of a `kind` and the `links` it knows, as the start of an address. Two starts in one bundle never overlap, so one link has one answer. Orchard has kinds of its own: `pull_request`, `feature_flag` and `metric`. Their fields are not written yet. |
| `acts` | What it can change outside. Empty means nothing. The only action is `set_exposure`, for a flag. |
| `token` | Optional. `read` and `act` each hold a command that prints a fresh token. It starts with an installed program, never with one of the bundle. |

**One reading.** This is how it is planned, and [some of it needs a trial first](../../docs/decisions/010-private-extensions.md#before-the-first-connector-runs). Orchard starts the program as it starts an extension: a folder and an environment of Orchard's choice, and nothing inherited. It should reach only the hosts in `reads`.

1. If there is a `token.read`, Orchard runs it with the rights of the owner, but without access to its own folder, and takes what it prints. The token is in memory for this one call. It is never stored, logged or shown.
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

[refused.json](refused.json) lists what must be refused. `rule` marks what no schema can see. A refusal never repeats what stands in `token`, because somebody may have pasted one there. Of everything else it repeats a name only if it is one plain word, so a bundle cannot speak as Orchard. Orchard starts all the same, without that bundle. Names of files in the bundle are never links. The bundle's own folder may be reached through one, and Orchard shows the real path.

**To see what is attached,** open Settings, then "Packs and bundles". A folder that was refused comes first, also one given with `--packs`. Below stand the parts that come later and the text of every skill, word for word.

**To check a bundle of your own,** in its own tests or before an update, run this from any folder. It is the only check that counts, because it uses the [rules of the start](../../crates/packs/src/bundle.rs). It changes nothing and starts no program. It exits with 0 if the bundle fits.

```sh
path/to/orchard/target/release/orchard check-bundle path/to/your/bundle
```

## Begin your own

Copy the [example](example/bundle.json) into a new repository, outside of Orchard's. Take away `extensions`, `kinds` and `connectors` with their folders until you need them. Give the bundle your own name in `bundle.json`, and rename the pack, its folder and its entry to match. Then check it.
