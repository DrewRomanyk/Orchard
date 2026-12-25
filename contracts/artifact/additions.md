# Overrides, requests and Create

**Decided on 2026-12-25 and not built.** Until it is, Orchard refuses each new field here as an unknown one. Whoever builds a part moves its text into [the contract](README.md) and takes it out of this page. The reasons are in decisions [018](../../docs/decisions/018-artifacts.md) and [014](../../docs/decisions/014-publishing.md), the steps and the cases in [the plan](../../docs/proposals/overrides-requests-create.md).

All of it is optional and stays in format 1. **Orchard asks a kind nothing new unless its `kind.json` has the field for it,** so a kind that knows nothing of this page gets the same lines as before.

## New fields of kind.json

| Field | Meaning |
|---|---|
| `place` | `{"title":"Repository","example":"github.com/acme/site"}`. The kind says for each artifact where it is, and the owner can make exceptions for one place. |
| `settings` | Values that the program needs and only the owner knows, such as a company's names of columns. At most 16, each like an input: `name`, `title`, `type` (any but `long_text`), `values`, `atLeast`, `atMost`, and `value` for what counts if the owner says nothing. |
| `parts` | `{"title":"Check","outcomes":{"failure":"failed","timed_out":"ran out of time"}}`. The kind can follow a named part, such as one automatic check. `outcomes` are its words for how a part can end, 32 at most. |
| `creates` | It can open a new artifact, see [Create](#create) |
| `actions[].canAsk` | `true` if somebody else can do something because of this action, such as a bot that reads a comment. Only then an override can make a [request](#an-action-whose-outcome-comes-later) of it. |
| `actions[].later` | The action itself can be such a request, such as a merge that waits in line. It has `happened`, and perhaps `failed` and `minutes`. |
| `actions[].choices` | [Ready-made choices](#ready-made-choices) for "by itself", 4 at most |

An override can use what these fields offer. Besides, it can always name, hide, fill in and allow the actions, and name the fields. Nothing else of a kind can be changed: not its fields' meaning, `always`, `possibleIf`, `protects`, `risk`, what it reaches or its program.

**What is new in the lines** ([question](question.schema.json), [answer](answer.schema.json)):

| Where | New | Only for a kind with |
|---|---|---|
| `found`, `made`, `reading` | `place`, one line of 300 characters at most | `place` |
| `look` (for each artifact), `act`, `did_it`, `moment`, `create` | `settings`, with all of them filled in for this artifact's place | `settings` |
| `look`, for each artifact | `follow`: `[{"name":"acme/merge","version":"9c1d…","own":true}]`, 16 at most | `parts` |
| `reading` | `parts`: what is known about exactly those in `follow` | `parts` |
| `did` | `"asked":true` if the change itself comes later | `later` |

- Two artifacts of one question can have different settings. Until the first reading names a place, the defaults count. If the place has others, Orchard looks a second time before it keeps anything.
- **A place names a repository, a project or a file, with its server.** `acme/site` alone could be on two servers. For `creates` from a commit it is `<host>/<owner>/<name>`.

## Overrides

An override is one JSON text for one kind, with [this schema](override.schema.json). It says what is different for this owner. It has no code. This one is whole:

```json
{
  "format": 1,
  "kind": "orchard/pull-request",
  "defaults": { "actions": {
    "create": { "starts": { "draft": true } },
    "run_ci": { "title": "Run CI", "does": "comment", "with": { "text": "/ci run" } },
    "close": { "hide": true }
  } }
}
```

[A made-up company "Acme"](overrides/acme.json) starts its CI and merges by comment, and one repository does neither. [A ticket](overrides/ticket.json) has other names of columns, and one project has others again. The kind of that ticket does not exist.

### Layers

| | Where it stands | |
|---|---|---|
| 1 | `kind.json` | The start |
| 2 | `defaults` | Everywhere |
| 3 | `places.<place>` | One repository, project or file |
| 4 | The [choice on the page](README.md#who-may-trigger-it) for a project, a task, an artifact | Only for who may trigger what |

**The narrowest that says something counts, value by value.** `with`, `starts`, `settings`, `valueTitles` and `later` go key by key. `who` counts as a whole, because half of a permission is none that somebody gave. **If a narrower layer names another `does`, that action begins anew:** nothing of `with`, `starts`, `later` and `who` comes from the wider ones.

The page shows beside each value where it comes from: "from the kind", "from you, everywhere", "from you, for github.com/acme/handbook", "for this task".

- If a kind has `place` and an artifact says none, the defaults still name and fill in the actions, but nothing in the override lets anybody but the owner act there. An exception for the place could forbid it.
- If an artifact's place becomes another one, such as after a renaming, the same holds until the owner confirms the new place on the artifact.
- If no artifact is from a place that the override names, the page says so. That finds a wrong spelling.

### What an action can say

| Key | |
|---|---|
| `hide` | Nobody can see or trigger it: page, panel, agent, rule or moment. `false` in a narrower layer brings it back. |
| `title`, `says` | Other words |
| `does` | The action of the kind that really runs |
| `with` | Inputs that are fixed. The question shows them, and nobody can change them there. In a text, `{version}` stands for the version that the yes is about, such as `/merge {version}` for a bot that compares it. |
| `starts` | Values that a form begins with, and that count if an agent leaves the input out |
| `later` | It is a [request](#an-action-whose-outcome-comes-later) |
| `who` | Who may trigger it, with the words of the [page](README.md#who-may-trigger-it): `may`, `when` for a [ready-made choice](#ready-made-choices), `conditions`, `input`, `everyHours`, `again` |

An action has a name of its own, such as `run_ci`. Then it is one more. Or it has **the name of an action of the kind and another `does`. Then it stands in for that one,** and nobody can reach the real one there, also not under another name.

**What stands in has to meet what both need.** For `merge` with `"does":"comment"`:

- `always` and `possibleIf` of `merge` and of `comment` hold together. So a rule can only let it happen while GitHub calls it ready and nobody wants changes.
- The question shows `protects` and `risk` of both. `seenByOthers` holds if one has it, `canBeUndone` only if both have it.
- `suggests` and `choices` are those of `merge`.
- **Its words are no way around it.** If an agent may write comments, it could write `/merge` itself. So whatever an agent sends with a line that begins like a line of a text in a stand-in, up to its `{version}`, is a draft for the owner, whatever the rule for comments says. That holds for the same `does` and for every other action with `canAsk`, such as an answer. Upper and lower case, spaces and signs that nobody sees do not matter, and a line with a mention such as `@acme-bot merge` counts anywhere in a line. A bot can know other words for the same thing, so the page says where the owner lets agents comment: "With a comment an agent can also give orders to bots that listen there."

In `who`, a condition can also be about a part by its exact name: `{"part":"acme/e2e","is":"missing"}`. The states are `missing`, `running`, `passed`, `failed` and `skipped`, for the present version. `missing` holds only if the program answered about it, and otherwise nobody knows. Such a condition is not offered on the page, because the kind cannot know the names.

### Where it is kept, and the owner's yes

Orchard keeps the text in its own data, never in a project and never beside the kind. Settings, Kinds of artifacts, "What is different for you" takes a file or a pasted text and gives the present text back as a file. **Orchard does not watch the file that it came from.**

Before the yes, the page shows the whole text and in words what it changes: each action that is new, stands in, is hidden or can happen without a tap, and for which tasks something would happen at once. The yes is for exactly this text and names the override that it takes the place of, so two open pages cannot undo each other.

"Everywhere" and "in this repository" under "Who may trigger it" write only `who` into the same text, with the same question. So there is one place for it, and no second list of rules.

**One tap still ends all rules of a project.** For each action that the override allows somebody, it saves "Only me" for that project.

**Refused, with the line and the reason:** a kind that is not there; a name that is none of the kind; `does` that names an action of the override, or one that something stands in for there; a condition in `who` on the `part` or `also` of a stand-in, because it only reports about itself; a value that the input does not take; `places` without `place`; a condition on a field that is not closed; `later` for an action without `canAsk` or `later`; a `part` without `parts`; `who.again` without `later`; by itself with an input that has no value; more than 64 KiB, more than 32 actions together, or two places that differ only in upper and lower case.

### After an update of the kind

The override stays. The page that asks for the yes to the new files shows it beside them, and that yes is for both. **An entry that does not fit any more rests alone, with the reason,** such as "The kind has no action `comment` any more." If it stood in for `merge`, there is no merge here until the owner repairs it. Orchard never falls back to the real one, because that one could be exactly what the company forbids.

A yes to an action, and a rule for it, rests on the digest of the kind's files. **If the override says something about this action at this place, it is the digest of those files and of the resulting action together,** without `who`. So another text for "Merge" lets the rules about merging rest, and no other rule. What readings are compared with stays the digest of the files alone.

## An action whose outcome comes later

A comment asks a bot to merge, and a job does it or fails. **The program's `did` then only means that it was asked.** An action is a request if its override has `later`, or if it has `later` in `kind.json` and the program answered `"asked":true`.

```json
"later": {
  "part": "acme/merge",
  "also": ["acme/merge-smoke"],
  "happened": [{ "field": "state", "is": "closed" }, { "part": "acme/merge", "is": "passed" }],
  "minutes": 60,
  "flaky": ["timed_out", "acme/merge-smoke"],
  "real": ["action_required"]
}
```

| Key | |
|---|---|
| `part` | The part that tells how it went, by its exact name |
| `also` | Other parts of the same request. They only tell why. |
| `happened` | What proves it, all together. Without it: `part` passed. For what stands in, `later.happened` of the action whose place it takes proves it too, so a real merge always counts. |
| `failed` | Fields that prove the failure, if there is no part |
| `minutes` | Until there is no answer, 60 if it is not there |
| `flaky`, `real` | [Why it failed](#trying-again): outcomes of the kind, or names in `also` |

It needs `part` or `happened`. **Prefer a part.** Fields tell that something is so and rarely that it failed. No text of a bot is ever read for it: a comment is words of others.

### States

| | |
|---|---|
| `asked` | The program did its part. Nobody answered yet. |
| `running` | A run of `part` that is new since the request is at work |
| `happened` | `happened` holds in a look after the request |
| `failed` | No run of `part` that is new since the request is at work, and the newest of them did not pass. Or `failed` holds, or the program [refused](#trying-again). |
| `no_answer` | `minutes` are over, and a look after that worked. It says whether a run began and never ended, or passed and the change is not there. |

`happened` is looked at first. **`no_answer` is no failure.** An answer that comes later still counts. The owner can also say how it went, as for an action that nobody is sure about.

**Nowhere does such an action read as `did`.** Its state on the page, in `earlier` of `read_artifact`, in the answer of `propose_action` and for a panel is `asked`, and `request` beside it has the state above. A panel gets `{"state":"asked","says":…}` for `orchard/suggest`. A task that waits for a merge still goes only by the repository or by the owner's word, [as before](../../docs/decisions/014-publishing.md). If a bot squashes the work itself and closes the pull request, that proves nothing there, and the owner says it.

### The parts of a reading

```json
"parts": [{ "name": "acme/merge", "version": "9c1d…", "run": "4711", "state": "failed", "outcome": "timed_out", "link": "https://…" }]
```

`state` is `running`, `passed`, `failed` or `skipped`, and `outcome` one of the kind's. The answer has every run of the names in `follow` for that `version`, the newest 20 for each. A name without a run is missing. **If the program cannot tell for sure, it leaves `parts` out,** and nobody knows.

- **`run` is another one for each new run,** also for a second try of the same job. If the source gives each message its own number, that is fine too. Orchard keeps the runs that it saw in the look right before the request, and only others count.
- **Look for each name at that version, without a filter.** The pull request kind leaves some checks out of `checks`, because GitHub does not count them. A part has to be there all the same.
- **`own` says that the part only reports about a request that stands in for an action.** Leave it out of every field that says whether the content is fit, such as `checks`, `not_passed` and `merge`, unless the source itself demands it. Otherwise a failed merge job makes GitHub call the pull request unstable, `always` does not hold, and no second try is ever possible. If you cannot tell whether that part is the only reason, leave the field as it is.
- GitHub runs a workflow that a comment starts [for the default branch](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#issue_comment), so its job is not among the checks of the pull request. The bot has to set a commit status there. Without one, only fields and `minutes` are left.

### Trying again

**Only a rule "by itself" repeats a request, and only one for an action with `later`.** An ordinary comment is never repeated. `again` in `who` says how often: `{"tries":3,"minutes":5}`. That is also what counts without it, and the sentence of the rule says it. `tries` counts all asks for one version, also those of the owner and of agents. The pauses are 5, 15 and 45 minutes, each three times the last, one day at most. An agent that may ask has the same limit, and a further ask is a draft.

**A definite no is a failed try too.** If the program answers `refused` for an action with `later`, nothing was changed, and that counts as one of the tries. It may say so only if the source itself said no, or if it never asked. Whatever leaves that open is `unsure` and is not repeated.

What Orchard does after `failed`, in this order:

1. **Another version is there.** The count begins anew, and the next ask is about the new one.
2. **`real` names the outcome or a failed part of `also`.** No second try. The task's agent gets the news.
3. **Otherwise it waits for the pause and looks again.** It asks again only if this is the same version, every condition holds, `always` too, it did not happen meanwhile, and no run of `part` is at work, old or new. A condition of the rule about `part` itself, such as "is missing", is only for the first ask.
4. **A condition does not hold.** If it is about a part that is missing or runs, Orchard goes on waiting. That uses up no try, and the page says for what. After `minutes` it tells the agent, and still goes on once the part is there. If it is about anything else, such as a failed test, a conflict or a reviewer who wants changes, that is a real reason, and the agent gets the news at once.
5. **All tries are used up.** It stands under "Needs you" with each try, its outcome and its link. One tap asks again and begins a new count.

**A next try is bound to what allowed it:** the resulting action with the kind's files, the place, and the rule or override that let it happen. If one of them is another one, it is cancelled, and the page says which. For this version only a tap asks again then. A pause only holds it up.

If `flaky` names the outcome, the page says "looks like a fault of the machines". If neither list names it, it says "nobody can tell why", and the limit is the same. If both do, it is `real`.

**A missing job is started by its own action.** `run_ci` in [the example](overrides/acme.json) runs by itself while `acme/e2e` is missing, and the merge waits for that part. Both are rules, so nothing here knows what a job is.

**What is never repeated by itself:** a request without an answer, an action that nobody is sure about, and anything while the project is paused or [ten actions in a row](README.md#who-may-trigger-it) are reached. Each try counts as one of the ten. **"By itself at most once for each version" has this one exception.** After a failure, a new version is a new reason, also if the fields of the rule are the same as before.

### New content, a crash, two at once

- **A change before the bot runs.** Orchard compares the version right before it asks, and cannot do that for the bot. If a stand-in has no `{version}` in a fixed text, its question and the sentence of its rule say: "“Merge” then happens with whatever is there when it runs." With `{version}` they say that only the bot can compare it.
- **Orchard itself sends no later commit** to a pull request while a request that stands in for an action, or the kind's own such as a merge in line, is open there. The page says why, and after `no_answer` the owner first says how it went. The other way round, nothing is asked while a commit is being sent. A request with a name of its own, such as "Run CI", holds nothing up: the commit may be its repair.
- **A new version meanwhile.** Orchard goes on following the request for the old one with `follow`, whose `version` stays the old one. A field that is `perVersion` says nothing about it then, and neither does a part of the new version. The others, such as `state` and `in_queue`, still count. If that decides nothing, it ends as `no_answer`. Until it has ended, there is no other request. If it then happens, the page and the news say that the content changed after it was asked, and name both versions.
- **A crash before the answer to `act`** leaves the action unsure, as today. `did_it` with the same operation decides. `did` makes a request that was asked at that time, with the runs that Orchard kept before it. `did_not` is a try that failed. **Without a trace it stays unsure and waits for the owner,** also if Orchard died before the comment was written, or the answer of the merge queue was lost. Nothing promises more.
- **A crash later** changes nothing. State, deadline and next try are stored, and the next look goes on. What ended while Orchard was off is found then. A deadline that passed meanwhile counts only after that look.
- **Two at once.** For one artifact and action only one can be open: unsure, `asked`, `running` or `no_answer`. A second one is refused with the time of the first. "Try again" after `no_answer` is the owner's tap and names the risk of doing it twice, and from then on only the newer one is followed. If a run of `part` that nobody asked for through Orchard is at work, a request waits for its end, and a tap is refused with its link. **What stays:** a run that begins only after the next ask, but belongs to an earlier try or to somebody outside of Orchard, looks like one of the newest request. Its outcome counts for that one.

### News

| Event | `suggests` | When |
|---|---|---|
| `request.happened` | `observe` | The kind has its own event for the change |
| `request.failed` | `wake` | Orchard will not try again by itself now: a real reason, no rule, or the last try |
| `request.no_answer` | `batch` | Once. It also stands under "Needs you". |

No kind can have these names, because of the dot. They can be chosen in `link_artifact` and `wait_for` like others. The action, the state, `why` (`real`, `flaky`, `unknown`, `last_try`, `waits`), the outcome and the names of the parts are facts. **The link to the job and every text of the source stand in `othersWrote`.** A failure that Orchard tries again itself is on the page only. Whether an agent starts is up to [decision 003](../../docs/decisions/003-dispatch.md), as for any news.

The change itself comes as news like any other, without `doneHere`: Orchard only asked for it.

## Ready-made choices

A kind can offer whole conditions under one name. Orchard shows them above "own conditions", in the kind's words, and knows nothing of what they mean:

```json
"choices": [
  { "name": "as_soon_as_possible", "title": "As soon as it can",
    "says": "Once all checks ended without a failure, the reviews that GitHub demands are there and nobody wants changes. If GitHub demands no review, it merges without one.",
    "conditions": [{ "field": "checks_ended_well", "is": true }] },
  { "name": "all_agreed", "title": "When all reviewers agreed",
    "says": "The same, and everybody who was asked has approved exactly this content. A comment is no approval.",
    "conditions": [{ "field": "checks_ended_well", "is": true }, { "field": "approvals", "atLeast": 1 }, { "field": "asked_without_approval", "atMost": 0 }] }
]
```

- **`always` counts besides,** and the sentence of the rule names all conditions. For the merge that is GitHub's word that it is ready, and nobody who wants changes.
- The owner picks one for everywhere, for one place, project, task or artifact. The start stays "Only me". In an override it is `"when":"all_agreed"`, and `conditions` beside it count too.
- An input that the choice leaves open is asked for below it, and begins with the artifact's present value.
- A saved rule keeps the name and the conditions of that moment. If the kind changes them, its files changed, and the rule rests.
- **The page says what it waits for now,** with every condition that does not hold and its present value: "Waits for: 2 people who were asked and have not approved." During a request it says since when, which try it is and when the next one comes. It needs no agent, and goes on after a restart, because it is worked out from the last look and what is stored.

**Two new fields of the pull request kind,** both `perVersion`:

| Field | Value |
|---|---|
| `checks_ended_well` | `true` if `checks` is `passed` or `passed_some_skipped`, `false` if a check failed or runs or there is none, unknown if `checks` is. Without it, a repository that demands no check would be "ready" in the minute before its first check appears. |
| `asked_without_approval` | How many people and teams were asked for a review and have not approved the present commit |

**`reviews_awaited` cannot prove the second one.** GitHub takes somebody off that list [as soon as they send any review](https://docs.github.com/en/rest/pulls/review-requests), also one with only a comment. So the kind counts everybody in `ReviewRequestedEvent` of the timeline, without those whose last such event is `ReviewRequestRemovedEvent`. Somebody has approved if their review in `latestOpinionatedReviews` is `APPROVED` for the present head, and was sent after the last time that they were asked. Otherwise somebody who approved, was asked again and then only commented would count, because the comment takes them off GitHub's list and leaves the old approval. A team has approved if such a review names it in `onBehalfOf`, counted from the last time that the team was asked. Apps do not count, because they mostly comment and never approve. If a list is cut off or somebody asked is not shown, the number is unknown, and nothing happens. GitHub answers `null` for a team that the sign-in may not see, and the kind's README has to say which right is missing.

## Create

An action needs something that is there. `creates` is for what is not:

```json
"creates": {
  "from": "commit",
  "title": "Open a pull request",
  "says": "Opens it from the accepted commit, which Orchard has pushed.",
  "input": [
    { "name": "title", "title": "Title", "type": "text" },
    { "name": "text", "title": "Text", "type": "long_text" },
    { "name": "draft", "title": "As a draft", "type": "yes_no" }
  ],
  "changes": "A pull request with the title {title} is open.",
  "risk": "Mails about it cannot be taken back.",
  "seenByOthers": true, "canBeUndone": false
}
```

For choices and overrides its name is `create`. A kind that has an action of that name cannot have `creates`. **`from` is only `commit` for now.** Something that needs no commit, such as a ticket or a message, gets another word there later.

**Orchard keeps the push. The kind never gets the code.** It gets one new question, only after the branch is there:

```json
{"format":1,"question":"create","place":"github.com/acme/site","commit":{"id":"9c1d…","branch":"orchard/new-menu","base":"main"},"input":{"title":"New menu","text":"…","draft":true},"operation":"…"}
```

It answers `did` with `made` (`id`, `title`, `link`, `place`), `refused` or `unsure`. It says `refused` if it knows no such place. With `did` it promises nothing: **Orchard looks at the place itself** whether an open pull request has this branch and exactly this commit, and only that counts. So after a lost answer there is no second question to the kind. Orchard looks, as it does today.

| After a stop | What Orchard does |
|---|---|
| Before the push, or in it | Pushes the same commit with the same ID, or finds it there |
| Before the answer to `create` | Looks. Found: it goes on. Not found: that proves nothing for ten minutes, and then the owner decides. |
| Opened, but not linked | Asks `find` with the link, and links. Only this is repeated. |

**First Orchard stores the pull request that it looked at itself, and then it links it** with the role "the pull request of this work". From then on its news comes to the task, and the choices for this kind count for it. The task shows only one card for both. Until then the card says "not linked yet", which is something else than a link that the owner ended: that one never comes back by itself.

**The link is confirmed if the yes that opened it could name the kind,** also if `gh` opened it. If no kind was allowed at that moment and one is later, the link waits for the owner's word, so no older rule acts there.

### Who may

The choices are the same: only me, the Lead, the worker, by itself. The start is "Only me", which is the [tap of today](../../docs/decisions/014-publishing.md) with one more field, "As a draft". What has to hold besides stands [in decision 014](../../docs/decisions/014-publishing.md#a-right-that-the-owner-can-give), and is no condition that anybody can choose. By itself needs no other one.

**There is nothing to send before the result is accepted, and by then the worker's run is over.** So a wish waits. This is the one exception from "the accepted result ends the right": here the right begins with it, and ends once something was opened. A wish belongs to the run that said it. If the result is sent back, it is gone, and the next run says its own.

The tool for agents:

| `create_artifact` | |
|---|---|
| For | worker, Lead. It does not end the run. |
| `kind` | Only if more than one can do it |
| `task` | Only for a Lead, and required then |
| `input` | A list of `name` and `value`, as in `propose_action`. What is left out begins as the owner sees it. |
| `why` | One sentence for the owner |
| Answers | `state`: `waits` (for the accepted result), `asks` (it is a draft for the owner, with `why`), `opened` with the `artifact`, or `refused` with the reason |

The same wish twice is one, and a new one of the same run takes its place. The answer never says "opened" for something that is only asked for. A wish without a rule fills the owner's form in, marked as the agent's words.
