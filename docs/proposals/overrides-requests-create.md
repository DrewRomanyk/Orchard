# Plan · Overrides, requests and Create

For the three who build what [decision 018](../decisions/018-artifacts.md) and [014](../decisions/014-publishing.md) decided on 2026-12-25. The format is in [the contract](../../contracts/artifact/README.md), and this page has only the work. Whoever builds the last part deletes it.

| | Behavior | Size | Data |
|---|---|---|---|
| **0** | The shared types, with no difference for anybody | Small | none |
| **A** | Overrides | Large | 42 |
| **B** | Requests, trying again, ready-made choices | Large | 43 |
| **Ca** | The owner's own Create: push, open, link, and what happens after a stop. **Built,** see [014](../decisions/014-publishing.md#each-opened-pull-request-is-an-artifact). | Medium | 44 |
| **Cb** | An agent's wish, its tool, and the right that the owner gives | Medium | 45 |

**0 goes first and is merged alone.** Then A, B and Ca are built side by side, each from there. Whoever built Ca goes on with Cb. **They are merged in the order A, B, Ca, Cb,** because an older Orchard that is at 43 already would never do the step for 42. If one is merged earlier, [the next free number](../../crates/store/src/lib.rs) is its, and the others move up. Whoever is merged later rebases, and tests the upgrade from the step before and from 41.

## Step 0

Whoever builds A does it. `orchard-core` gets a module `effective`, which reads nothing and knows no JSON:

```rust
/// One action as it is at one place, after all layers.
pub struct Effective {
    pub name: String,                   // what the owner, rules and agents say
    pub runs: String,                   // the action of the kind that the program gets
    pub stands_in_for: Option<String>,
    pub title: String, pub says: String,
    pub inputs: Vec<Input>,             // without the fixed ones
    pub fixed: Values, pub starts: Values,
    pub always: Vec<Condition>, pub possible_if: Vec<Condition>,
    pub sets: Vec<String>,
    pub later: Option<Later>, pub choices: Vec<Ready>,
    pub who: Option<Choice>,            // from the override
    pub from: BTreeMap<String, Layer>,  // Kind, Everywhere, Place, by the name of the value
    pub changed: bool,                  // the override says something about it here
    pub rests: Option<String>,          // why it does not fit any more
}
pub struct Later { part, also, happened, failed, minutes, flaky, real }
pub struct Ready { name, title, says, conditions }
pub struct Again { tries: u32, minutes: u32 }
pub struct Part { name, version, run, state: PartState, outcome, link }

pub fn effective(kind: &OfKind, over: Option<&Override>, place: Place) -> Vec<Effective>;
```

- **`effective` is the only way to an action from then on:** `kinds.rs` (`action`), `acting.rs`, `who_may.rs`, `agents_outside.rs`, `moments.rs`, `artifacts.rs` and the page. In step 0 it returns the kind's actions as they are.
- `Condition.field` becomes `of: Of`, with `Of::Field(name)` and `Of::Part(name)`. A part's state is kept among the values of a reading under `part <name>`. No field can have that name, because of the space, so conditions and grounds need no second way.
- `Choice` gets `ready: Option<String>` and `again: Option<Again>`. The JSON of old rules reads as `None`.
- `ActionState` for the page and for agents gets `asked`, which nothing sends yet, with its line in `known.ts`.

**Step 0 opens no field in the three schemas.** Each part opens its own when it works. So nobody can write a field that does nothing.

## Who owns what

| File | A | B | C |
|---|---|---|---|
| `core/src/effective.rs` | **owner** | `Later`, `Again` | |
| `core/src/request.rs` (new) | | **owner:** `after(request, reading, now) -> Next` | |
| `core/src/artifact.rs` | layers in `says` | **owner** of `Choice::allows`, `Standing` | |
| `packs/src/kind.rs`, the schemas in `contracts/artifact` | `place`, `settings`, `canAsk` | `parts`, `later`, `choices`, `asked`, `follow` | `creates`, `create` |
| `packs/src/override.rs` (new) | **owner** | | |
| `store/src/overrides.rs`, `requests_outside.rs`, `wishes.rs` (new) | the first | the second | the third |
| `store/src/action_rules.rs` | which rule counts | `standing`, `begin_by_rule` | a rule for `create` |
| `store/src/sendings.rs` | | | **owner** |
| `host/src/orchard/acting.rs` | the resolved input, `runs` | **owner** after the answer to `act` | |
| `host/src/orchard/who_may.rs` | layers, "Everywhere" | `act_by_rules_at`, what it waits for | `may_create` in a file of its own |
| `host/src/orchard/artifacts.rs` | `place`, `settings` | `follow`, `parts` | `find` after opening |
| `host/src/orchard/sending.rs`, `runner/src/git/publish.rs` | | | **owner** |
| `host/src/tools.rs`, `contracts/worker-tools` | | `asked` in `earlier` and answers | `create_artifact` |
| `kinds/pull-request` | `place`, `canAsk`, the mark | `parts`, `later`, `choices`, two fields | `creates`, `create.mjs` |
| `kinds/flag-file` | `place`: the real path of the file | | |
| `web/src/screens` | `KindFolder`, `Kinds`, sources of values | `ActOn`, `WhoMay`, `Artifact` | `PullRequest`, `Settings` |

In a file that two touch, whoever is not the owner adds and moves nothing. The names of the new Host answers are fixed here, so that the page can start with the mock:

| Address or type | |
|---|---|
| `GET /api/kinds`: `override` | A: `{number, text, actions, rests, unusedPlaces}` or `null` |
| `POST /api/kinds/{id}/override/look` | A: `{text}` → `{fits, problems: [{at, why}], changes: [sentence], atOnce: [task]}`, and nothing is stored |
| `PUT`, `DELETE /api/kinds/{id}/override` | A: with `after`, the number that was on the screen, and `files`, the digest of the kind |
| An action of an artifact | A: `standsInFor`, `fixed`, `from`, `rests` |
| What was done: `request` | B: `{state, why, part, outcome, link, since, until, tries: […], nextAt}` beside `state: "asked"` |
| Who may, at an artifact: `waitsFor` | B: `[{title, needs, is}]` |
| `POST /api/tasks/{id}/pull-request` | C: also `draft` |
| `Task.wish` | C: `{by, input, why, state}` |

### A also does

- `{version}` in a fixed text, filled in from the version that the yes is about, and the two sentences about it.
- **The invisible mark of a comment goes behind the text,** after an empty line. In front of it, a bot that wants its command first may not see it. Old comments keep theirs, so `unmark` and `traces` know both places.
- `did_it` after a crash asks with exactly what was sent, also if the override changed meanwhile. So `artifact_actions` keeps the whole input with the fixed values, and `runs`.

### B also does

- Sending a later commit asks in its own first step whether [such a request is open](../../contracts/artifact/README.md#new-content-a-crash-two-at-once), and a request asks the same about a sending. B adds that one question to `sendings.rs`, which C owns.
- The program of the pull request kind says `refused` for GitHub's definite no already (`Refused` in `github.mjs`). What is new is only that this counts as a try.

- The merge of the pull request kind answers `"asked":true` when it only waits in line, and gets `later` with `happened` (`state` is `merged`) and `failed` (`in_queue` is `false` and `state` is `open`). Today that reads as done.
- `act` of `merge` asks GitHub itself whether anything stands in the way, so it has to leave the same `own` parts out as `look`. A kind's own merge has none, so this matters only if both exist at one repository.
- The two fields that the ready-made choices need, with the timeline of requested reviews.

### C also does

Ca has the cases C1 to C4, C8, C11 to C13 and C15 to C22, and Cb the others.

- Cb: `NewSending` makes the commit from `title` and `credit`. A title of its own for the pull request must not get into the commit, so it is another column.

## Data

```sql
-- 42 (A)
CREATE TABLE kind_overrides (
    space TEXT NOT NULL, kind TEXT NOT NULL, number INTEGER NOT NULL CHECK (number > 0),
    text TEXT NOT NULL CHECK (json_valid(text)),
    files TEXT NOT NULL,             -- the digest of the kind at the last yes
    set_by TEXT NOT NULL, set_at INTEGER NOT NULL, ended_by TEXT, ended_at INTEGER,
    PRIMARY KEY (space, kind, number)) STRICT;   -- one that has not ended for each kind
-- artifacts: place TEXT, place_before TEXT (set until the owner confirms the new one)
-- artifact_actions: runs TEXT (empty in old rows: the same as `action`)

-- 43 (B)
CREATE TABLE action_requests (
    space TEXT NOT NULL, action TEXT NOT NULL,   -- the row in artifact_actions
    artifact TEXT NOT NULL, name TEXT NOT NULL, version TEXT NOT NULL,
    later TEXT NOT NULL,             -- as it was at the ask
    seen TEXT NOT NULL,              -- the runs that were there before
    state TEXT NOT NULL CHECK (state IN
        ('sending', 'asked', 'running', 'happened', 'failed', 'no_answer')),
    run TEXT, outcome TEXT, link TEXT, why TEXT,
    bound TEXT NOT NULL,             -- digest of the resulting action, place, rule or override
    asked_at INTEGER, until INTEGER, ended_at INTEGER, next_at INTEGER,
    new_count INTEGER NOT NULL,      -- 1 if a tap of the owner began to count anew
    told INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (space, action)) STRICT;
-- unique: (space, artifact, name) while asked, running or no_answer and not tried again

-- 44 (Ca)
-- sendings: opens TEXT (the kind, or empty for gh), operation TEXT, draft INTEGER,
--   shown TEXT (stands for how that kind opened one then),
--   confirms TEXT (the kind that the yes named), artifact TEXT (empty: not linked yet)
-- upstreams: opens TEXT (a kind, `gh`, or empty for the only kind that can)

-- 45 (Cb)
CREATE TABLE create_wishes (
    space TEXT NOT NULL, id TEXT NOT NULL, task TEXT NOT NULL, kind TEXT NOT NULL,
    run TEXT NOT NULL, result TEXT,  -- of that run, once there is one
    input TEXT NOT NULL CHECK (json_valid(input)), why TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('waits', 'asks', 'opened', 'declined', 'outdated')),
    at INTEGER NOT NULL, PRIMARY KEY (space, id)) STRICT;
-- sendings: request_title TEXT, allowed_by INTEGER (the number of the rule)
```

- A request row is written in the same step that sets the action to `running`, as `sending`, with `seen`. So a crash loses neither.
- The reading, the state of the request, its news and the next try are one step.
- The number of a pull request is stored before anything links it. `artifact` is written with the link and stays when the owner unlinks. So "not linked yet" is an empty `artifact`, and "unlinked by the owner" is the end in `artifact_links`.
- `action_did` counts the reading up for the ask, as today. A request that ends counts it up once more, or an agent could wait for a reading that it saw before the end.

## What has to be tested

"No" is a case that must fail or do nothing. Each rule is broken once on purpose, and a test has to notice. Use a stand-in for GitHub, and a clock that the test moves. New journeys are named in [the page on checks](../first-tasks/README.md), and `scripts/check-contracts.py` gets both examples and a list of refused overrides.

### A · Overrides

| # | Case | Expected |
|---|---|---|
| A1 | A kind without any new field, with and without an override of titles only | The same lines to its program, byte for byte |
| A2 | "Run CI" posts its fixed text | One comment, exactly `/ci run` in the first line, and the mark last |
| A3 | Defaults, a place, a rule for a project, a task and an artifact, all about one action | The narrowest counts, and the page names the source of each value |
| A4 | The handbook's `"does":"merge"` over a stand-in | The kind's own merge, without the text or `later` of the wider layer |
| A5 | The place in other upper and lower case | It counts |
| A6 | **No:** a stand-in for Merge by itself while a reviewer wants changes, or GitHub is not ready | Nothing is written |
| A7 | **No:** another action whose `does` is the merge that something stands in for | The override is refused |
| A8 | **No:** a worker that may comment sends `/merge`, with spaces, in capitals, or in the third line | A draft |
| A9 | **No:** a hidden action, by an old page, a panel, an agent, a rule, a moment | Refused each time |
| A10 | **No:** `always` in an override, an unknown key, a fixed value that the input does not take, two places that differ in case only | Refused with the line |
| A11 | **No:** the text changed between the look and the yes, in a second window | The later yes is refused |
| A12 | The kind loses `comment` with an update | Only those entries rest, with the reason, and there is no merge at all |
| A13 | A rule for Merge from before the override | It rests until the owner says yes again. A rule for another action goes on. |
| A14 | **No:** a kind with `place` says none, or the repository was renamed | Nothing happens by itself from the override |
| A15 | "End all rules" of a project | Nothing happens by itself there, also not from the override |
| A16 | The override changes while an action is unsure | `did_it` asks with what was sent |
| A17 | A ticket kind of the test with the names of columns, one project with others | Each look gets the values of its place |
| A18 | Flag file: a step of 10 a day everywhere, and one file only by the owner | Both hold |

### B · Requests

| # | Case at "Acme" | Expected |
|---|---|---|
| B1 | The comment is there, and nothing answered | `asked` on the page, in the panel, for the agent. **No `did` anywhere,** and a task that waits for the merge goes on waiting. |
| B2 | The bot merges. The bot closes, and its check passed. | `happened` both times |
| B3 | **No:** a person closes it, and the check failed or is missing | Not `happened` |
| B4 | The merge job fails once and then works | Two comments, 5 minutes apart. No agent is woken. |
| B5 | It fails always | Three comments, after 5 and 15 minutes. Then "Needs you" with three links. **No fourth.** One tap makes one more and begins a new count. |
| B6 | `acme/e2e` is missing | Run CI once, the merge waits, and then one comment. The wait used up no try. |
| B7 | **No:** `acme/e2e` failed with `failure` | No second Run CI, no merge, the agent has the news with the link in `othersWrote` |
| B8 | `acme/e2e` timed out | Run CI again within its limit, although the condition "is missing" does not hold any more |
| B9 | **No:** a reviewer only commented | "When all reviewers agreed" waits, although nobody is on GitHub's list any more. The page says for whom. |
| B10 | A reviewer approved an older commit, was taken off, or a team was asked | Waits, does not wait, waits for a review on behalf of the team |
| B26 | **No:** a reviewer approves, is asked again for the same commit, and only comments | Waits |
| B11 | **No:** nobody was asked and nobody approved; the list of requests is cut off; a team that was asked is not shown; no check has appeared yet | Nothing is merged |
| B12 | The merge job's own failed check makes GitHub say "unstable" | A second try is possible. **No,** if another check failed as well, or GitHub demands this one. |
| B13 | A new commit while the job runs, and then the job fails | No second ask before that end. Then a new count for the new commit. |
| B14 | A new commit while the job runs, and then it is merged | `happened` by `state`, and the page and the news say that the content was another one. A `perVersion` field of the new commit decides nothing. |
| B15 | The agent repairs it, and the fields of the rule are the same as before | A new ask |
| B16 | **No:** a run from before the ask ends; an old new run fails while a newer one is at work | Counts for nothing; not `failed` yet, and no next try |
| B17 | Killed before the comment, after the comment and before its answer, while it waits, between failure and next try | Never two comments for one try. With a trace it goes on. **Without one it is unsure and waits for the owner,** also if nothing was written. |
| B18 | Orchard is off until after the deadline, and the job passed meanwhile | `happened`, never `no_answer` |
| B19 | No answer in time | Exactly that, once, under "Needs you". **No** second ask by itself. A late answer still counts. |
| B20 | Two taps at once, a tap and a rule, two windows | One comment |
| B21 | **No:** paused, dropped, unlinked, rule ended or ten in a row, right before the second try | No comment |
| B22 | **No:** a comment without `later`, with a rule by itself | Never twice for one version |
| B23 | The program leaves `parts` out | Nobody knows. Not "missing", so no Run CI. |
| B24 | Merge queue of GitHub, without an override | `asked`, and then `happened` or `failed` when it left the line. If the answer of the queue is lost: unsure without a trace. |
| B27 | GitHub refuses the kind's own merge (405, 409), and another time it answers 502 | A failed try with the same limit. **No** second try for the 502: it is unsure. |
| B28 | `/merge {version}`, and `/merge` alone | The commit stands in the comment. Alone, the question and the rule say that whatever is there counts. |
| B29 | **No:** a later commit is sent while a merge is asked for or has no answer; while only Run CI runs | It waits and says why; it is sent |
| B30 | **No:** the override, the kind's files, the place or the rule changes during the pause before a try | Cancelled, and the page says which. A tap asks again. |
| B25 | A panel of a stranger that does not know `asked` | It gets `says`, and nothing breaks |

### C · Create

| # | Case | Expected |
|---|---|---|
| C1 | The owner's tap, as a draft | Pushed, opened by the kind, stored, linked and confirmed, one card on the task |
| C2 | No kind can open one, or the owner allowed none | As today, through `gh`. A kind that is allowed later links it, **not confirmed,** and an older merge rule does nothing there. |
| C3 | Killed after each step, and each answer lost once | One branch, one pull request, one link. If only `find` fails, the pull request is stored as "not linked yet", and only the linking is repeated. "Finish" asks the kind nothing before ten minutes are over. |
| C4 | The kind says `did`, and there is none, or one with another commit. Or ours is in it with more on top, or it is no draft, or `find` names another one | Not opened, and the page says what is there. With ours in it: linked and **not confirmed.** Another one is never linked. |
| C5 | A worker wishes for it, and the result is accepted by the owner, with and without the right | Opened, or the owner's form with its words |
| C6 | **No:** before the acceptance; after "Send back"; for a wish of an earlier run | Nothing leaves the computer |
| C7 | **No:** the Lead accepted; a check failed or is missing; a workflow file changed; the repository became public; another base or author; a refused word in the title | A draft with the reason. **Nothing was pushed.** |
| C8 | **No:** a branch or pull request of somebody else with that name | Untouched |
| C9 | **No:** a word of the agent in the commit, or in the text while the input is not open | It is not there |
| C10 | **No:** a second result while the first pull request is open | Needs a tap, whatever the choice says |
| C11 | Pull requests that were open before the update, and a rule "merge by itself" | Linked and not confirmed. **Nothing is merged.** |
| C12 | The owner unlinks one | It stays so, after a restart too |
| C13 | **No:** the program finds something of the repository in its question | Only place, commit, branch, base, inputs and settings |
| C14 | A merge rule for the project, and Create by itself | The new one falls under it at once, and the sentence of Create says that |
| C15 | The owner changed how one is opened, for one repository | It counts there and nowhere else. A tap or "Finish" for how it was before opens nothing. |
| C16 | **No:** the owner hid it for this repository, or their entry does not fit any more | Nobody opens one, also not `gh`, unless they choose it |
| C17 | **No:** GitHub calls the repository something else now | Nothing is sent. Of one whose kind does not say where it is, nothing happens by itself. |
| C18 | **No:** an override calls it a request, or wants more than one try | Refused with the line. Orchard looks at the place itself, so there is no outcome to wait for. |
| C19 | A rule asks a bot to merge what was just opened | It is read at once, and the bot is asked. No later commit goes there before that has an end. |
| C20 | **No:** while the commit is on its way, the owner hides Create, changes how the kind opens it, or chooses somebody else | The branch is there, and nobody opens anything. The page says so and offers to send it anew. |
| C21 | **No:** somebody else opened one from our branch with our commit, before us or after a lost answer | It is linked, and no rule acts before the owner says that it belongs here |
| C22 | **No:** the kind gives our address the ID of another artifact | Nothing is linked. Orchard asks again later. |

## Left open

- Teams. In 25 merged pull requests of a public repository, everybody who had reviewed was still in the timeline of requests, so people can be counted that way. The teams there came as `null`, so `onBehalfOf` was never seen with one. B tries it once with a sign-in that sees teams.
- A repository that demands no check: a quick check can end before a slow one appears. The owner names the slow one as a part, as "Acme" does.
