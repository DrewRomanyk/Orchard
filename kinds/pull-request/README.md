# Pull request

Pull requests on github.com, on a `*.ghe.com` and on a GitHub Enterprise Server. [kind.json](kind.json) says what it reads and changes, for an owner. This page is for who builds its panel or changes it.

Try it with `node cases/play.mjs`, until `orchard check-kind` does the same.

## What is surprising

- **Each GitHub gets only its own token.** `ORCHARD_TOKEN` goes to github.com. For any other host the program asks `gh auth token --hostname`, and without a sign-in there it sends nothing. If `gh` has another server as its default, `ORCHARD_TOKEN` is that server's, and github.com refuses it.
- **An artifact is never `gone`.** GitHub answers the same for a deleted repository and for one that this account may not see.
- **`approvals` is about the newest commit.** GitHub itself can still count an older approval. `older_approvals` and `review` say so.
- **`checks` is `passed` only if no required check is missing.** `none` means that no check exists and none is required. `merge` is GitHub's own word about a merge.
- **An entry names the line where a comment was written.** The line where it is now changes with each commit, and Orchard would take that for an edit. It is in `data`.
- **An answer in a conversation has no `about`,** because it is about today, also if the conversation began at an older commit.
- **Orchard hears of 200 entries at most.** Entries that are older than a gap are left out, so nothing is missing between those that are there.
- **A comment has the invisible mark `<!-- orchard:operation -->` before it.** Only it proves after a lost answer that the comment was written.
- **A merge never passes a rule.** GitHub lets an administrator do it through the API without a word, so the program refuses as long as GitHub says that something blocks it. GitHub refuses the pull requests of its own "stacks" here. Its other way to merge takes everything below along, and nobody said yes to that.

## `data` for a panel

Times are as in GitHub's API, and `link` can be `null`. If all of it is too large, the longest list is cut and `cut` is `true`. Bodies of comments and reviews are not here but in the entries with the same ID.

| Name | One item, or the value |
|---|---|
| `checks` | `name`, `workflow` or `null`, `state` (`passed`, `skipped`, `running`, `failed`, `missing`), `required`, `says`, `link`, `started`, `finished`. `missing` is a required one that did not report. |
| `files` | `path`, `change` (`added`, `modified`, `deleted`, `renamed`, `copied`, `changed`), `added`, `removed`. The first 300; the field `files` has the number of all. |
| `reviews` | `id`, `by`, `state` (`approved`, `changes_requested`, `commented`, `dismissed`), `may_approve`, `current` (about the newest commit), `at`, `link`. The newest 100, oldest first. |
| `awaited` | `name` of a person or team, `code_owner` |
| `conversations` | `file`, `line` where it is now or `null`, `resolved`, `outdated`, `comments` with the IDs of their entries, the newest 50. Open ones come first. The ID of any comment is the input of `answer`. |
| `chain` | `number`, `title`, `link`, `head`, `base`, `draft`, `here`. Open pull requests that build on each other, the lowest first, about 20 at most. `here` is this one. Alone, it is the only item. |
| `queue` | `position` and `state` in the merge queue, or `null` |
