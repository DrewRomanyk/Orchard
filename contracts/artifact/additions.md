# Create

**Decided on 2026-12-25 and not built.** Until it is, Orchard refuses each new field here as an unknown one. Whoever builds it moves this text into [the contract](README.md) and deletes this page. The reasons are in [decision 014](../../docs/decisions/014-publishing.md), the steps and the cases in [the plan](../../docs/proposals/overrides-requests-create.md).

It is optional and stays in format 1. **Orchard asks a kind nothing new unless its `kind.json` has `creates`,** so any other kind gets the same lines as before. For `creates` from a commit, a [place](README.md#kindjson) is `<host>/<owner>/<name>`. In [an override](README.md#what-is-different-for-the-owner), `create` is an action like the others, with `starts`, `with`, `hide` and `who`. Its schema has the word already, and Orchard refuses it until it does something.

## The format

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

## Who may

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
