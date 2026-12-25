# 003 · Separate receipt, consent and execution

Proposed conservative defaults, except [who can start work automatically](#who-can-start-work-automatically), which is accepted. The core tests evaluate routing decisions given trusted inputs. They do not establish provider compliance or authenticate a click.

1. A connection permits delivery of approved fields into an Inbox. Never launch a model merely to receive or summarize a message by default. Treat attachments and comments as untrusted data.
2. A personal subscription belongs to its authenticated owner, independent of who created the project. Other members can collaborate within project permissions. No member can dispatch against another person's plan. Block shared proxy jobs even after a click. Determine the trigger from authenticated provenance on the Host. Keep a shared job classified as shared even if the UI forwards it.
3. Incoming messages and new chained requests wait for the owner by default on personal routes, apart from the accepted exception below. Show source, exact content, attachments, destination, billing and scope. A human can decline, redact or create their own permitted task. “Send to agent” is specific to one revision and recipient. It grants no permission for follow-ups. Never convert an external message to an owner request just because someone clicked.
4. Managed execution also defaults to review, apart from the same exception. Allow automatic processing only on an explicit, revocable route with permitted senders, event types, data, budget, expiration and bounded delegation. A user may require manual review even where automatic processing is permitted. An API key alone confers no shared rights.
5. Recheck identity, provider terms, source and destination grants, budget and current revision for every effect and child. Unknown permission denies dispatch. Record request and decision IDs. Use a fresh action key per authorized effect. Never silently change billing or provider.
6. Replaying a decision retrieves its receipt. Dispatch requires a fresh policy check against current state. Use a stable action identity and reconcile ambiguous remote outcomes before retry. An unqueryable runner with an uncertain outcome requires intervention.

## Council

Use council only when requested for a consequential decision. Separate independent review from normal verification. Keep reviewers read-only and scoped, cap rounds and cost, reproduce material findings and preserve dissent. The Lead can recommend a resolution. Only the designated human can approve a consequential change. The [council skill](../../packs/engineering/skills/council/SKILL.md) is guidance, not a scheduler.

## Who can start work automatically

Accepted by Drew on 2026-12-21. This covers two things only: sending PR comments and reviews to an agent, and one automatic revive of a failed worker. What was accepted later is below. Every other incoming or chained request still follows rules 3 and 4.

| Account doing the work | Default | Can the owner change it? |
|---|---|---|
| Claude subscription | Ask me | No |
| ChatGPT plan or Google plan | Balanced | Yes |
| API key | Balanced | Yes |

Balanced sends comments only from people the owner chose, and asks again after 10 automatic batches without a new commit. Nobody is chosen at first. The owner can add single accounts or pick Everyone for a connection. The owner also decides on a budget, either a limit or No limit on purpose. Until then nothing starts by itself. A spent budget stops all work on that account. A shared job never runs on a personal plan under either setting.

**A comment is information, never permission.** It cannot approve a design, add a grant or release anything, whoever wrote it. The rest of these rules waits for a connector:

- A batch is everything that waits when the worker next takes messages, so a review with 12 comments counts once. Only a commit that the pull request never had before starts the count of 10 again.
- With Ask me, one tap sends every comment on screen. What arrives later waits for the next tap.
- The worker fixes what fits the approved design. What it cannot place goes to the Lead. A change of the design goes to the Lead first, and to the owner where [only they decide](012-who-decides.md#what-always-goes-to-the-owner).
- Comments from the owner's own login follow the same setting, because agents post under that login too.
- Orchard cannot tell whether a comment hides a change of the design. The review against the approved acceptance cases has to catch that.

**When a worker fails,** only one part of the system retries, and the response depends on the error. The automatic revive is not built: every restart is the owner's tap.

| What happened | Claude subscription | Other accounts, on Balanced |
|---|---|---|
| Dropped connection, overload, server error | The provider's own tool retries, Orchard does not | The same |
| Those retries ran out, or the session went quiet | One tap to revive the same session | One automatic revive, then ask |
| Usage limit | Wait, or resume at the reset if the owner chose that. Never another account. | The same |
| Expired sign-in, denied permission, model refusal | Ask. Never retried. | The same |
| The session cannot be revived | One tap for a new worker | A new worker within the budget |
| Unknown result, or the worker used its own logins | A person looks first | The same |

A restart of a dead session counts as a new worker, even with the old conversation, because the first process might still run.

**Why a Claude subscription always asks.** This is Orchard's choice. Anthropic's terms do not state this exact rule. Its consumer terms bar automated access unless it uses an API key or Anthropic explicitly permits it. It permits this in its own tools, and we found nothing that extends that to another tool doing the same job. A tap keeps the owner as the one asking.

**Why the others can be automatic.** OpenAI and Google both document a local tool running their agent on the owner's own plan. Neither mentions a run that starts because someone else commented, so the owner chooses whose comments count. API terms are built for automation.

**Why every account needs chosen people.** A comment is untrusted text that can steer an agent, whoever pays. Everyone includes bots and, on a public repository, strangers. That is the owner's choice to make, so it is never the default and never assumed from a missing name.

The setting belongs to the account, not the task. Moving a task to another account applies that account's setting.

### A Lead may start workers

**Accepted by Drew on 2026-12-22. Not built yet, see [issue 8](https://github.com/DrewRomanyk/Orchard/issues/8).**

A Lead that the owner started may start any workers for its project, including Claude workers on a Claude subscription. There is no fixed number. A project or an initiative has a limit on how many tasks run at the same time, and may have one for Claude alone. Each worker still uses the owner's own sign-in in the provider's unmodified tool.

**What this rests on.** Anthropic says that `claude -p` and third-party apps [draw from the limits of the plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan), so it knows about such use. No page we found says whether a Claude session may start others through a separate tool. Drew's message or tap starts the chain, and stopping the Lead starts no more. The remaining risk is Drew's choice. If Anthropic publishes a rule, look at this again.

**What stays as it is.** A comment from somebody else and an automatic restart never start work on a Claude subscription.

### Which models a tool offers

Orchard keeps no list of models, because such a list gets old. It asks the tool, and only when the owner opens a page that shows the answer, or when a choice is about to be used. No request goes to a model. The answer counts until the version of the tool or the sign-in changes. Codex does not say who is signed in, so there it counts for an hour.

- **Claude Code** answers the first question that programs around it ask, `initialize`, and then ends because no task follows. It runs with the closed settings of a worker.
- **Codex** has `codex debug models`. It is meant for finding faults, so it may go one day. Signed in, it first asks OpenAI for a newer list.
- **Antigravity** lists its models only when signed in. Nobody has looked at that answer yet, so Orchard does not ask.
- **An account that is paid by use** has the models that the owner named. How hard they can think is not known.
- **A plugin** says them if it has the optional call [`models`](../../contracts/runner/README.md#the-models-of-an-account). It is asked only when the owner opens a list or the choice, never before a start. Its answer counts for an hour, or until the plugin's files or the version of the account's tool change. The button that asks an account again also makes the list old, but the page has it only while something is wrong with the account. The T3 Code plugin never says that its list is complete, because T3 Code shows only some models. The page says so, and the owner can write another name.

**The owner chooses with the tap that starts or continues a worker.** They can take one of the list or write a name, and choose the effort. The page always says beside the button what is chosen.

- **At first nothing is chosen,** and the tool takes what it takes by itself. A worker that goes on in the same phase with the same account starts with the choice of the last one. What was chosen last for a phase of this name on this account, in any task of the project, is one tap away. A choice never goes along to another account.
- **Orchard never puts another model in the place of the chosen one.** At a usage limit the work waits. If the tool refuses the name, the run fails with the tool's own reason. We tried that with both tools.
- **A name that is not in the list goes to the tool as it is,** because a list can be older than a model. An effort that the tool's list does not give to the model starts nothing. Codex would pass on any word, and Claude Code would go on without it.
- **A start that nobody taps looks at a list of at most a minute.** If the model has gone, the start waits with that reason. Meanwhile Orchard asks the tool nothing for it, not even who is signed in, and looks at a new list only after ten minutes. A model that comes back is noticed only by asking, and on a plan nothing is asked often in the background. The start does not wait that long if the owner asks the tool, or if the list was read anew for another reason. For the page and for a tap, the kept list goes on counting.
- **A plugin** gets a model or one of three efforts if it says that it can choose them.
- **What was asked for is kept with the run, and it is no proof of what answered.** The page names a model as the one that worked only if the tool did. Claude Code names it with each answer. Codex says it only if another one answered, and only if the service tells it. So otherwise the page says what was asked for, and that nobody said which one answered.
- **The Lead's choice is part of its setting** and counts from its next run on. If a question may start the Lead, the model has to be in the tool's list, as for other work that starts by itself. If the list no longer has it, the Lead does not start and its questions go to the owner with that reason. A tap that starts the Lead lets the tool decide about the name.

A test looks at the installed programs: `cargo test -p orchard-runner --test real real_tools_say -- --ignored --nocapture`.

### Approving a task may start it later

**Accepted by Drew on 2026-12-23. Not built yet, see [issue 95](https://github.com/DrewRomanyk/Orchard/issues/95).**

When the owner approves a task, alone or in a Lead's list, the approval says when it starts and on which account, for example "Starts by itself with Claude when 'Save the plan' is merged". That tap is the approval, also for a Claude subscription. It ends if the design, the account or the waits change, if the task is dropped, or if the owner takes it back. It does not cover a restart after a failure.

### What the owner approved beforehand

**Accepted by Drew on 2026-12-23, see [issue 95](https://github.com/DrewRomanyk/Orchard/issues/95).**

The owner can approve that phases of a task start by themselves, with the approval of its design or later. The approval says when it starts and on which account, such as: “Implement starts by itself with Claude once “Save the plan” is merged.” Then nobody is asked again. This holds on every plan, also on a Claude subscription, because the owner asked for exactly this work beforehand.

- **It holds for** the phases that it names, on the account that it names, once each. None of them had a worker before.
- **It ends** if the design, the account or what the task waits for changes, if the task is dropped, or if the owner takes it back. A stricter wait ends it too. The page says why, and the owner is asked again. Whatever runs already goes on.
- **It does not cover** a restart after a failure, a question that was answered, a comment from somebody else, or sorting what comes in. On a Claude subscription these still ask.
- **Money comes first.** Without a budget or No limit, nothing starts by itself.
- **It starts like a tap on Start.** Both go through [the same checks](../../crates/host/src/orchard/first.rs), so a new check counts for both. The base branch and the merges are read again right before. If something is in the way, the owner reads why, and Orchard tries again every minute.
- **It needs the merge that it waited for.** If the commit that it would start from does not have it, or nobody can tell, it does not start by itself, and the owner decides with a tap on Start. If nobody can tell, that one tap answers for the later phases too. [The contract of the waits](../../contracts/waits/README.md#who-said-that-a-point-is-reached) has the rule.
- **The tool is asked right before,** and only an answer to a question from after that moment counts. The owner approved a plan. If the tool is signed in with an API key by now, or gives no answer, nothing starts. Once the owner is signed in with the plan again, it goes on by itself.
- **It is asked once more before the agent starts,** as for every start, because preparing can take minutes. If the answer is another one, or somebody else is signed in than when the start was recorded, no agent starts. A stop counts until the very end. The approval of this phase is used up then, although no agent ran: the run says so and why, and the next start needs a tap. The other phases of the approval still start by themselves. To give it back, Orchard would need a sure sign that nothing of the first worker ever ran, and a second worker without a tap.
- **It is for whoever was signed in.** Claude Code says who that is, and Orchard keeps a hash of it, never the address. If it is somebody else, or if it does not say who, the approval ends. Without that answer none can be given on a Claude subscription. Codex and Antigravity never say it, so there the sentence names the limit.
- **"Ask me first" does not reach back.** Once a worker has begun, the owner stops it there, as after a tap. A late approval brings nothing back that was taken back since. It carries the number of the newest approval and whether that still held, and the page gets both also once all of it has started.
- **The budget is the one of the moment it starts,** as with a tap. It counts from when it is changed.
- **The approval names the model and the effort,** or that the tool takes what it takes by itself. It is one choice for all its phases, and in a Lead's list one for each account. The tool's list is looked at with the approval and again before the start. If it no longer has the model or the effort, nothing starts and the owner reads why. While the tool gives no list, exactly the approved name goes to it, and it can refuse. A name that is in no list needs a tap on Start, because nobody looks on when a mistake in it fails.
- **Not through a plugin.** Each run there needs its own tap. The approval is refused, and so is the start. `core` has that as the route `Plugin`.
- **Not built yet:** one tap for a whole list of tasks, and the Lead's tool that proposes such a list.

`core` has the rule in [beforehand](../../crates/core/src/beforehand.rs) and as the trigger `ApprovedStart`.

### A question may start the project Lead

**Accepted by Drew on 2026-12-21, and on 2026-12-22 without a fixed number of questions.**

This is a third thing that may start by itself. It needs all of the following. Drew turned it on for that project. The account is not a Claude subscription, which `core` enforces. A budget or No limit is set. The question comes from a worker Drew started, never from an outside event or a shared job. The Lead's last run ended normally and is confirmed stopped. After a usage limit, a failure or a stop, Drew acts first. The Lead cannot start, approve, accept or decide anything. [Decision 012](012-who-decides.md) proposes how the owner can let it approve and accept. That is not built.

### The owner writes to the project Lead

**Part 1 of [issue 8](https://github.com/DrewRomanyk/Orchard/issues/8).** The owner can write to the Lead at any time. That tap is an owner's request, so it may start the Lead on the account chosen for it, also on a Claude subscription. The page shows that account, and the tap carries it.

- **The right to start belongs to the tap, never to the message.** If the Lead is at work, nothing starts and the message waits until it looks again. It cannot finish before it answered, so that run normally does. If the run fails, is stopped or meets a usage limit, the message stays and starts nothing, whatever happens later: another worker's question, a restart, another sign-in, or a Lead that was removed and set again. The owner taps once more and need not write it again. This holds for every account.
- **The owner reads that a message waits for their tap.** `GET /api/inbox` has these projects as `leads`. It leaves out a Lead that is at work, still stops, or has a question that starts it or goes to the owner in a moment.
- **A question that the last Host left** wakes the Lead when a Host starts, by the rule for questions above. On a Claude subscription, or if the owner did not allow it, it goes to the owner at once.
- **A Lead that starts for a worker's question,** by the project's own setting, reads and answers a waiting message too.
- **The conversation belongs to the project** and outlives every run. The next Lead gets the last 20 messages and every one without an answer. If more than 20 wait, it gets the oldest 20 of them first and reads how many more there are.
- **The Lead writes only when the owner wrote.** "With the Lead" means that this run read the message, and is only for the page. An answer names the last message that it answers and settles that one and the earlier ones, because a message that Orchard sent can still get lost on the way. After 10 messages in one run it may finish without an answer, and the message waits. Its words approve, answer and start nothing. Neither do the owner's: a message is no approval of a design and no answer to a question.
- **A usage limit that comes after the tap** is not looked for again right before the agent starts. The provider tells the agent then, and the owner may start one at a limit anyway.
- **Not built yet:** a list of tasks that the Lead proposes and the owner approves with one tap.

### An account that is paid by use

**Asked for by Drew in [issue 22](https://github.com/DrewRomanyk/Orchard/issues/22). Work starts on one of either tool.**

[Pay by use](../pay-by-use.md) says how to add and use one. Such an account belongs to one tool, Claude Code or Codex. It has the address of a gateway or none for the maker's own, the models as they are called there, headers that are no secret, and a command that prints a fresh token.

- **Orchard keeps the command, never a token.** It runs the command once before it saves, and does not save if the token stands in the account itself. If the command fails, the owner reads the code of its end and not what it said, because a token can be in there.
- **Only a terminal adds one,** with `orchard account add`. Orchard runs that command as the owner, so somebody who only has the page, or an agent that has it, cannot bring one in. The command has no shell around it. Whoever needs a pipe writes `sh -c '…'` and sees that.
- **A gateway gets one fixed header or more if it wants them.** Public setup pages of gateways ask for some, for example to turn on a mode or to [name the provider behind it](https://portkey.ai/docs/integrations/libraries/claude-code). Orchard refuses one that sounds like a secret. A gateway that takes its token only in a header of its own does not work yet, because both tools send a fresh one only in the usual place.
- **A command from the owner's own setup is only for the address there.** Otherwise the token of a gateway could go to the maker, or to another gateway.

**How a run uses it**

- **The Host gets the token, and the tool asks the Host.** The tool could run the command itself. Then the command would stand in a file or an argument of each run, and would run once for each of them. So the tool gets a small helper of Orchard's that proves its run, as `orchard mcp` does. The Host runs the command, hands the answer to the run that asked, and writes it nowhere: no log, no page, no evidence, no arguments. If a gateway repeats a token in an error, the log says "(a token)" there, also where only its start is left. For this the Host remembers the last tokens while it runs, only in memory. The tool asks its helper again when a token has ended, so the run goes on.
- **Each run gets an empty settings folder of its own.** So a plan that the owner is signed in with never steps in and pays, and no token of it reaches a gateway.
- **Only one model does the work of a run,** the one that the owner chose or else the first of the account, also the small work that Claude Code does on the side. Codex does not know names of a gateway, says so once in each log, and uses its settings for an unknown model.
- **On Linux, during a run Orchard keeps the tool from every other address.** The tool runs in a network of its own, which has one way out to the gateway and one to Orchard's tools and tokens for this run. It is the [way out of a closed room](008-runner-contract.md), and the tool's own sandbox for commands stands inside. The tool sees the same files as before. If a computer cannot build this, nothing starts on such an account, because the owner chose it for one address. There is no switch for that. The questions for its version and whether it is ready run outside of it, because no agent works then.
- **The owner confirms where the address is:** on the internet, in their own network or on this computer. A name can be made to lead elsewhere, and the name alone does not show it. `orchard account add` looks, shows it, and keeps it with the address. So it is part of what an approval beforehand counts for. On Linux the Host looks once before a start, so a gateway that moved costs no run, and the way out looks again at each connection. Each account has one place. Whoever moves with a laptop makes two accounts with two names, so nobody has to guess which network is meant.
- **A company's proxy is confirmed itself, with its place** ([issue 328](https://github.com/DrewRomanyk/Orchard/issues/328)). Behind it, only the proxy knows where the gateway is. So the account keeps no place for the gateway then, and an entry with both is refused when it is read too. Orchard never looks up that name, asks the proxy in its own words, and tries no second way. The tool may ask only for the gateway, never for the proxy. The owner reads that the proxy decides where the name leads, and right before the yes what its operator could do if it opens encrypted connections, because Orchard cannot tell. Linux only: on a Mac a proxy setting for the tool guarantees nothing, so nothing starts there. Settings of an organization that name a proxy stay refused until tests with the real tools show that Orchard is still the first hop.
- **Each entry of the file is judged alone.** One that does not fit starts nothing and says why, and the others go on. The owner's choices for it stay in the store, because its mark ends them anyway once the settings are others. If Orchard cannot tell which accounts are there, it forgets nothing.
- **What stays open on Linux:** the tool can still use other programs on this computer to send something: through a service such as Docker or systemd, or by changing a file that another program runs later. Only a whole closed room stops that, and for that Orchard has to know every file that each tool reads. The gateway itself also gets whatever the tool can read.
- **On a Mac it is shown by a test and not enforced,** and the owner reads that with the account. An account without a confirmed place starts nothing there either, and after that nobody checks where the address leads. [A test](../../journeys/paid-by-use.rs) runs each real tool where every other address in the world is a trap.
- **On a Mac `sandbox-exec` cannot enforce it.** Tried on macOS 27.2 on 2026-12-24, without an agent:
  - macOS refuses a sandbox inside another one with other rules: `sandbox_apply: Operation not permitted`, also if the outer one allows everything. Codex starts one for each command. `codex sandbox /bin/echo` of 0.179.0 works alone and fails with these words inside another. By its documentation Claude Code does the same for its commands. That was not tried.
  - If Orchard's sandbox took the place of the tool's own, commands would reach the gateway too, and that is worse than today.
  - A rule for the network can only name `localhost` or every address: "host must be * or localhost in network address". So even without the first point it would need a proxy of Orchard's on one port. That much works: with only that port open, other ports, other addresses, socket files and the search for names were closed.
- **Settings that an organization manages win over the account.** If they send the tool somewhere else, nothing starts, and the owner reads where it would go. Nothing starts either if they give Claude Code a token, a key or a command for one of their own. We tried each with the real tool: it goes along beside the token of the account or in its place, so somebody else would pay and Orchard would not know that token.
- **An approval beforehand ends** if the address, its place, a proxy, the models, a header or the command change.

**What may start by itself on it**

Such an account follows the row "API key" above, also with Claude Code, because the terms of the providers for plans do not speak about it. `core` has that as [`route_by_use`](../../crates/core/src/lib.rs), and no plan can get it: the Host and the store each have to know the account as one that is paid by use, and the stricter answer holds.

- **It asks at first,** unlike the row, because every run costs money and Orchard does not count it. Only the owner's tap under Accounts changes that.
- **A question starts the Lead only with three decisions of the owner:** that one, the one in the project, and No limit. A [pause](#a-paused-project) holds in any case.
- **Chosen comments and a restart after a failure** follow the same choice in `core`. Nothing in Orchard uses it for them yet. Whoever builds one of them first lets the page say so, and an earlier yes does not count for it before that.
- **A shared job and a message from somebody unknown** never start it by themselves.
- **It asks again** if the address, the models, a header or the command change, like an approval beforehand. The same holds if a plan takes its place. An account that was taken away and comes back is a new one, also for the budget and for what was approved beforehand, once Orchard started without it.
- **The token of a Claude plan is refused,** whatever the tool and the address, when the account is added and at each run. Orchard knows it by its beginning, `sk-ant-oat`. So it also refuses a [workload token](https://platform.claude.com/docs/en/manage-claude/workload-identity-federation) of the Claude API, which begins in the same way and is paid by use. And it cannot see a gateway that itself uses a plan.

### A paused project

**See [issue 111](https://github.com/DrewRomanyk/Orchard/issues/111). It is built, up to the page.**

The owner can pause a project. Then only their own taps start anything in it. A phase that was approved to start by itself, a question for the Lead, a replacement after a failure and a comment of a chosen person all wait. This also holds for a new Host, because the pause is stored. While nothing can start by itself, nobody asks a tool in the background whether it could.

- **One place decides.** `RoutePolicy::evaluate` answers whether something may start now, and nobody can ask it without saying how that stands with a pause. The store reads the pause in the transaction that makes the worker. Two answers leave it out on purpose, because nothing starts with them: saving an approval for later, and what a Lead at work may keep.
- **The owner's taps work as always.** Approving, accepting, answering and writing to a Lead at work need no word about the pause. An approval to start by itself is saved and waits.
- **Workers that run finish, or stop with the same tap.** The owner chooses. Only workers that were on screen are stopped. "Let them finish" means everybody who works at that moment, also one that began since the page was drawn. The page then shows who is still at work. A Lead at work keeps what it took before. Every question that no Lead took goes to the owner. One that they give to that Lead by hand comes back to them if it ends without it, because it is no right to start another Lead, with or without a pause.
- **The end of a pause is no approval.** What got ready meanwhile starts because the owner approved exactly that before, and every condition [above](#what-the-owner-approved-beforehand) is looked at again. This matters most on a Claude subscription. The owner reads the list before the tap, and the tap carries it. If the list changed, nothing happens and they see the new one. Whatever has no such approval asks, and so does a worker that was stopped. An approved start that something else holds back, such as a tool that is signed out or an account that changed since, stands in that list with its reason. The count of what waits leaves it out.
- **A tap names the pause that was on screen** when it pauses, goes on, chooses or holds a task, or starts one or the Lead. Its number only goes up, so an old page starts nothing in a project that was paused since.
- **A tap that lets one task go on also names what was said about that task.** Each task has a number that goes up when it is chosen or held, and when an approval to start by itself is saved or ends. Otherwise a page that missed a "Hold it again" would undo it, and one that missed an approval would let go of it. It counts only during a pause, and what happens to another task does not change it.

Three choices, with their reason:

1. **What asked before the pause is quiet too.** It is not gone: one line counts it and leads to the project, with the questions of workers apart. A pause that still asks is none. One function in the Host says what may ask, so Needs you, its number and the notifications agree. A pull request that stopped halfway still asks, because half of it is outside of this computer already.
2. **A chosen task goes on until it is held again** or until the next pause, with its questions and its approved phases. The owner's start or Continue chooses it. If each phase needed its own tap, choosing a task would be no more than a start.
3. **Checks go on,** and so do reading GitHub and handing out accepted work. They belong to work that was started before and use no plan. Each check can still be stopped.

### What the providers say

Checked 2026-12-21 against the public pages. This is our reading, not legal advice.

| | Not allowed on a personal plan | Allowed or offered | Not settled |
|---|---|---|---|
| Anthropic | Making the account "available to anyone else". Access "through automated or non-human means" except with an API key "or where we otherwise explicitly permit it" ([consumer terms](https://www.anthropic.com/legal/consumer-terms), section 3). Third-party developers routing requests through plan credentials "on behalf of their users" ([Claude Code legal page](https://code.claude.com/docs/en/legal-and-compliance)). | Signing in to the unmodified Claude Code. A subscription token [for "CI pipelines and scripts"](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token). Its own [auto-fix](https://code.claude.com/docs/en/claude-code-on-the-web#auto-fix-pull-requests), which answers review comments by itself. [Channels](https://code.claude.com/docs/en/channels), a preview that pushes outside events into a local session and checks senders against a list. Only approved channels run normally. | Whether a separate local tool may start Claude Code when someone comments. Plan limits "assume ordinary, individual usage". |
| OpenAI | Making the account "available to anyone else". Getting around rate limits ([terms](https://openai.com/policies/terms-of-use/)). Using the Codex app-server sign-in for "commercial or hosted services" ([app-server](https://learn.chatgpt.com/docs/app-server)). | Local and open-source apps using a person's ChatGPT plan, through [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source), a preview. The person can cap each app's weekly use. Its own [tasks triggered by PR comments](https://learn.chatgpt.com/docs/automations). For CI it still [recommends an API key](https://learn.chatgpt.com/docs/auth/ci-cd-auth). | Runs that a local app starts because someone else commented are not mentioned |
| Google | Using Antigravity sign-in tokens in other software. Using it as a raw model proxy. "Sharing, pooling, or reselling" a plan ([Antigravity terms](https://antigravity.google/terms)). | Running the unmodified tool in headless mode, including when another harness calls it. The [FAQ](https://antigravity.google/docs/faq) says so directly. | Runs started by someone else's comment are not mentioned |

Google's "raw model proxy" limit is about using Antigravity only for model replies while another program runs the agent. Orchard must therefore hand Antigravity a whole task and let it run its own steps and tools. That is our reading of the terms, which separately allow calling it "as a tool or subagent from another harness".

Orchard must stay local or open source to use a ChatGPT plan this way. A paid or hosted Orchard needs OpenAI's approval first.

Look at this again before connecting any real account, if a provider publishes a clear rule for local orchestrators, or if one of these pages changes. If a page becomes stricter, that account goes back to Ask me.

## Provider boundaries

Before enabling a route, verify the agreement for the actual account. An organization's own contract can differ from the table above. Run each provider's unmodified tool with its own sign-in, and never hold, copy or share its credentials. Consent is an Orchard product control, never an exemption.
