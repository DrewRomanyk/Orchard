# What Orchard can learn from Paperclip · 2026-12-23

**Keep building Orchard, and take over how Paperclip handles open questions.** Its list of what needs a person is ahead of ours. Its rules about who decides are a good model. It does not keep two agents out of one local folder, and we found no acceptance of an exact commit after checks in a clean copy.

Claude Opus 5.6 read [`82eb03f`][pin] and ran nothing. No second model has reviewed this. **Code** means read in the code, **docs** means only its documentation says so, **experimental** means off unless somebody switches it on.

**It is the real one:** MIT, a repository from March 2026, linked from its own website, last release on December 22. GitHub counted about 124,000 stars, 350 contributors and 2,400 commits in the last 30 days. Most commits come from one person, and about 7,000 issues and pull requests were open.

## Take over

| Idea | What Paperclip does | What it would change here |
|---|---|---|
| **One problem, one row** | A failed run and the task it blocks [count as one][group], led by the part that can be acted on. Blocked work is ordered by [how many tasks it holds up][weight]. Code. | [Needs you](../../web/src/screens/Needs.tsx) should say "holds up 3 tasks" and sort by that. **Medium** |
| **Put away until it changes** | "Archive" and "snooze" hide a row for one person and decide nothing. A [fingerprint of the content][print] brings it back when something changes. Code. | We have only planned [Snoozed](../phase-inbox.md). Store what was seen with it. **Medium** |
| **Close without an answer** | [Withdraw][close] ends an outdated question for everybody and is never a yes. A question about an [older version of a document][stale] ends as outdated by itself. Code. | Needed once a worker goes on while its question waits ([issue 6](https://github.com/DrewRomanyk/Orchard/issues/6)). The Host today shows only [the first open question of a step](../../crates/host/src/orchard/show.rs). **Medium** |
| **Asked for, and in force** | For a question, it stores [who was asked to decide, who may, and why these differ][policy]. A company limit can only make it stricter. The rule is [checked again][audience] at the decision. Code. | The shape for [issue 107](https://github.com/DrewRomanyk/Orchard/issues/107): the workflow suggests, the project limits, the task shows the result and its reason. **Medium** |
| **An end to back and forth** | After [three rejections by agents][rounds], the review goes to a person, if the task names one. A person's own rejection starts the count again. Code. | One more condition in issue 107. **Small** |

## Leave

| What | Why |
|---|---|
| **A newer question replaces the older one** | The same agent's [earlier question in a task expires][newer], even if it was about something else. Code. Ours should be replaced only if the worker names it. |
| **Two ways to protect a rule** | A review step and a [quality review][quality] are protected in different ways. The second compares the whole requirement, and only a person may change it. Copy that one, so that a rule keeps its content and not only its name. |
| **Several agents in one folder** | On the own computer and over SSH, a second run [starts beside the first][folder] and is told to coordinate through commits. Only other machines wait. Code. A copy for each task is [experimental][isolated]. |
| **Plugins that draw and decide** | Their code [runs as part of the page][plugin] and can call everything the page can. Docs. The documentation [rules out][forbid] that plugins approve, yet the code has [a permission to do it for a person][respond]. This confirms our choice in [decision 010](../decisions/010-private-extensions.md). |
| **A budget in money only** | Work on a subscription [counts as zero][budget], so it never fills a budget. Docs. We need the limits of plans ([issue 16](https://github.com/DrewRomanyk/Orchard/issues/16)). |

## Look at again

| When | What to read |
|---|---|
| Another thread steers all projects ([108](https://github.com/DrewRomanyk/Orchard/issues/108)) | Its [MCP server][mcp] acts for a person, with separate rights to read, write and configure. For approvals it gives only a link. Docs. |
| Agents on other machines ([3](https://github.com/DrewRomanyk/Orchard/issues/3), [21](https://github.com/DrewRomanyk/Orchard/issues/21)) | Its own runner connects outwards and [renews a lease][lease]. Work from a lost machine goes on only from a [verified save][recover]. Docs. The simple HTTP adapter [only triggers][http]. We found no way to adopt a Claude or Codex thread that already exists. |
| A hosted database | Each change is [marked][migrate] by whether the previous release still works with it. Docs. |
| A used-up plan | All tasks that wait for the same reset can share [one row][window]. Docs. |

## The other questions

- **A stale card or a repeated answer:** the first answer wins. The second gets an error, and the inbox can say [who was first][first]. Code. Orchard already refuses an old version and a second answer.
- **Can an agent pose as the owner?** On a computer without a login, Paperclip looks at which process asks. Its docs [name the gap][local]: a detached process gets past that, unless an extra key is required.
- **Above all projects:** "Coordinator" is the name of [its page][coord], not of an agent that oversees everything. Each agent has a lasting chat and can hand out tasks in its company. Docs.
- **Workflows:** review and approval steps on a task, and pipelines with stages. A task waits until another is [done][wait], and circles are refused. Code. Our points, such as merged, are finer.
- **Data:** PostgreSQL, which it starts by itself, with 576 migrations so far. Later starts [ask before they migrate][start] or refuse. Code. It saves a [copy every hour][backup]. Docs.
- **If it is killed:** a run whose process is gone becomes [failed, and may be tried once more][lost]. Code. Uncertain actions in other tools [wait for a person or proof][recover]. Docs.

## Would the owner be better off with Paperclip?

**The strongest case for it.** It exists, and we are still planning much of it: a hosted page with data that outlives the computer, several people, a phone view, agents on rented machines, connectors and MCP. It is free to change.

**Still no, for this owner.**

1. **The core differs.** Orchard promises that nothing counts before the owner accepts an exact commit, checked in a clean copy. Paperclip's steps approve a task's status with a comment. Its [record of a decision][record] has no commit in it.
2. **Adding it is costly.** A plugin can add pages and decisions, but we found no way for it to hold back a task that Paperclip counts as done. The other way is a fork of over four million lines, almost half of them tests, that gets about 80 commits a day.
3. **Its default is the risk that we avoid:** several agents in one folder.
4. **It wants something else:** a company of agents that works around the clock.

**Do not build a second Paperclip either:** no chat channels, organization of agents or catalog of connectors without a need. If the hosted page for several people becomes more urgent than exact acceptance, the answer changes. Then try one real task there, on a throwaway project, before starting issue 21.

**Not verified:** how any of it behaves when it runs, a lost machine, the work of an update, and whether its use of subscriptions fits [our rules](../decisions/003-dispatch.md). "We found no" means that a search showed none.

[pin]: https://github.com/paperclipai/paperclip/tree/82eb03f10ebeee8586d28773d235545fff9051c8
[group]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/server/src/services/attention.ts#L1240-L1294
[weight]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/server/src/services/attention.ts#L873-L889
[print]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/server/src/services/attention-item-model.ts#L467-L504
[close]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/packages/shared/src/types/attention.ts#L341-L351
[stale]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/server/src/services/issue-thread-interactions.ts#L2432-L2519
[policy]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/server/src/services/issue-thread-interactions.ts#L501-L542
[audience]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/server/src/services/issue-thread-interaction-resolution.ts#L203-L215
[rounds]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/server/src/services/issue-execution-policy.ts#L934-L962
[newer]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/server/src/services/issue-thread-interactions.ts#L5951-L5963
[quality]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/server/src/services/required-quality-review.ts#L23-L32
[folder]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/server/src/services/heartbeat/environment-selection.ts#L661-L715
[isolated]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/packages/shared/src/validators/instance.ts#L50-L52
[plugin]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/doc/plugins/PLUGIN_SPEC.md?plain=1#L23-L24
[budget]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/docs/api/costs.md?plain=1#L81
[mcp]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/doc/public-mcp.md?plain=1#L236-L248
[lease]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/packages/paperclip-runner/docs/durable-recovery.md?plain=1#L34-L54
[recover]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/doc/task-recovery.md
[http]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/docs/adapters/http.md
[migrate]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/doc/DATABASE.md?plain=1#L277-L318
[window]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/docs/api/attention.md?plain=1#L38-L46
[first]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/server/src/services/attention-already-closed.ts
[local]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/doc/DEPLOYMENT-MODES.md?plain=1#L111-L123
[coord]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/doc/PRODUCT.md?plain=1#L496
[wait]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/server/src/services/issues.ts#L3131-L3154
[start]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/server/src/index.ts#L450-L525
[backup]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/doc/database-backups.md
[lost]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/server/src/services/heartbeat/recovery.ts#L2978-L2985
[record]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/packages/db/src/schema/issue_execution_decisions.ts
[respond]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/packages/shared/src/constants.ts#L1598-L1607
[forbid]: https://github.com/paperclipai/paperclip/blob/82eb03f10ebeee8586d28773d235545fff9051c8/doc/plugins/PLUGIN_SPEC.md?plain=1#L1044-L1052
