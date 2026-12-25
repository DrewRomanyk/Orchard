# Pull request

Pull requests on github.com, on a `*.ghe.com` and on a GitHub Enterprise Server. [kind.json](kind.json) says what it reads and changes, for an owner. This page is for who builds its panel or changes it.

## Another GitHub than github.com

`ORCHARD_TOKEN` goes only to github.com. For any other host the program asks `gh auth token --hostname`, and without a sign-in there it sends nothing.

`gh` keeps a sign-in in the keyring of the computer if there is one. A program that Orchard starts may not reach that keyring, and then the kind says that it finds no sign-in although `gh` works in a terminal. This helps, once for each server:

```sh
gh auth login --hostname git.cafe.example --insecure-storage
```

The sign-in then stands in a file of `gh` that each program of this account can read. If `gh` has another server than github.com as its default, `ORCHARD_TOKEN` is that server's, and github.com does not accept it.

## What the words mean at GitHub

| Here | At GitHub |
|---|---|
| `checks` | Check runs and commit statuses of the newest commit. `passed` only if no required one is missing. `none`: there is none, and none is required. |
| `merge` | `mergeStateStatus`. `ready_without_all_checks`: only checks that are not required did not pass. `not_allowed_yet`: a rule of the branch blocks it. `needs_update`: the rules want the newest commits of the target branch first. |
| `review` | `reviewDecision`. GitHub can still count an approval of an older commit. |
| `approvals` | Approvals of the newest commit by people who may write. Everybody with an account can approve, and that does not count here. |
| `in_queue` | The merge queue. It has a way to merge of its own, whatever was chosen. |

## What is surprising

- **An artifact is never `gone`.** GitHub answers the same for a deleted repository and for one that this account may not see.
- **An entry stands where its comment was written.** The line where it is now is in `data`.
- **An answer in a conversation has no `about`,** because it is about today, also if the conversation began at an older commit.
- **A comment has the invisible mark `<!-- orchard:operation -->` before it.** Only it proves after a lost answer that the comment was written.
- **A merge never passes a rule.** GitHub lets an administrator do it through the API without a word, so the program refuses as long as GitHub says that something blocks it.
- **GitHub refuses the pull requests of its own "stacks" here.** Its other way to merge takes everything below along, and nobody said yes to that.
- **After an accepted result the kind proposes a merge** only if `merge` is `ready` and the newest commit is the accepted one. It proposes the way that this account used last.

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
