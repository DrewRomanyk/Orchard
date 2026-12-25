# 004 · Two doors into the Host, and a window

Decided while building the MVP Host, not yet accepted by Drew.

**How each side signs in.** The owner uses a code of 128 random bits that the Host prints only to its terminal. It works once, for 10 minutes. The Host keeps sessions in memory only. A run has a random token for one space, phase and generation, and the Host keeps its hash. The token reaches `orchard mcp` through a private file, never through arguments or the environment, which other processes can read. Every request needs the exact local name and port, and every change also the exact origin.

**Two sides, one list.** Owner routes start with `/api`, run routes with `/worker`. Each route names who may use it, and the router adds the guard from that, so a route without a guard cannot be written. The [journey](../../journeys/sign-in.rs) reads the same list and tries every wrong credential on every route. A token on the owner side and any sign of a browser on the run side are refused outright.

**A window to look through.** A tool that the owner connects, such as a conversation in Claude Code, can read [what needs them and how each project stands](../../contracts/reader/README.md). If they allow that too, it can leave a draft of a new task for them. We did not make that a role of a run, because each new tool for a run would then need somebody to think of it. It has routes of its own under `/reader`, a list of its own with three tools, and behind the two that read a trait without any change. The bridge, the proof and the refusal of browsers are the same as for a run.

**A tool may write something down, and only the owner makes work of it.** An idea often comes up in a conversation outside of Orchard, and copying it by hand loses half of it. So a tool can leave a draft: a project, a title, an outcome and a design if there is one. The page opens it in the form for a new task. The owner reads it, changes it, picks the workflow and creates the task, or throws it away. The rules: a tool never decides in the owner's name and starts nothing, and nothing on the owner's plan with a provider ever starts by it.

- **A table of its own.** A draft is no task and no message. A Lead that starts for a worker's question also reads the messages that wait for it, so a draft among them would reach a Lead without any tap.
- **A tap of its own, off at first.** Whoever connected a tool was told that it can only read. The permission goes back on the same page, and what the tool left before stays.
- **Few, and not for ever.** Five drafts of one tool can wait. One that nobody opens for 30 days is thrown away, and so are all of a tool that the owner disconnects. The text goes with the draft. What stays is that it was there, so the repeat of a call never leaves a second one, and is told when the first has ended.
- **Another project is no obstacle.** The project can be paused by the time the owner reads the draft. A paused project asks for nothing, so its drafts only count in its pause. The form says so, and another project can be picked.

The risks, and what is done about each:

- **A worker writes its own next task.** This is the main one. The tool reads what workers wrote, and a worker can ask it for a draft that gives more freedom or money than the owner meant. A filter would promise more than it holds. So no tap accepts a draft from a list, nothing in the form is folded or cut, hidden characters are spelled out and links are plain text. The form says that this tool also reads text by workers. What the outcome and the design say about Money, Permissions, Personal data and Release is shown above them and decides nothing. If a heading cannot be read for certain, the form says that too, because a disguised one would otherwise look as if there were nothing. The form never says that a draft is harmless. The new task still needs its design approved, and starts by a tap like any other.
- **Where it comes from gets lost after the tap.** Then the text looks like the owner's own. So the task says for good which tool wrote its first text. The brief of each of its workers says it too, and that only the approved design is an order. A Lead reads the same with a question of such a worker, because it answers from that design. The plan with all titles does not say it.
- **Tools talk to each other.** Two connected tools could use drafts as a letter box that the owner never looks into. So no tool can read a draft, its own neither. `what_needs_me` only says how many wait.
- **Any program that runs as the owner can use the tool's file.** It could read before, and with the permission it can leave drafts too. The page says that beside the permission.

Later, and not built: a draft of an answer to a question, and a message to a Lead. Both reach a run sooner than a task does, and a Lead would then have to be told with each of them that a tool wrote the text.

**A name of its own.** A browser sends a cookie to every port of a name, so any local web server at `localhost` or `127.0.0.1` would receive Orchard's. The owner's side therefore answers only at exactly `http://orchard.localhost:<port>`, and its cookie names no domain, so it stays with that name. At another local name there is only a page that points to the right one. Workers use `127.0.0.1` and nothing else. The Host listens on `127.0.0.1` and `::1` with one port and refuses to start if either is taken, because a browser tries both for the name.

Chrome, curl and the WebKit of macOS resolve the name on a Mac without any setting.

**The cookie is only half of a session.** That name alone was not enough. The page of any local server, whatever its own name, can send its tab to `orchard.localhost` with its own port. From the next request on, that server gets the cookie. This was tried in Chrome and in the WebKit of macOS, and the server could act as the owner.

So signing in also gives the page a key, once, in its answer. The page keeps it in `localStorage`, which belongs to the name and the port, and sends it as `X-Orchard-Page-Key` with every request, also to read. The Host keeps only hashes of both halves. One without the other is a stranger, who hears the same as somebody without a session. The key takes the place of the earlier CSRF header. The cookie stays, because no script can read it.

| What happens | What the owner sees |
|---|---|
| The answer to signing in is lost | "Orchard did not answer". The code may be used up, and then a new link signs them in. |
| A reload, a second tab, another browser that signed in | They stay signed in, each browser with its own session |
| The browser stores nothing, or its storage was emptied | The page works until it loads again. Then it asks for a code. If nothing can be stored, it says so beside the code. |
| An installed page with storage of its own | It asks for a code once |
| Orchard starts again | Every session has ended, as before |
| A page from before this rule is still open | It asks for a code, refuses it with "This page is older than Orchard. Load it again and sign in there", and leaves the code unused |

**A service worker that a stranger left behind is sent away.** While Orchard is off, another program can take its port and leave a script in the browser that answers in place of Orchard's page. With each visit the browser asks for a newer version of that script. An error would let it stay, also in WebKit. The Host answers with one that removes itself, whatever the script's address, and allows it the whole site as the stranger's was. A browser checks that anew with each version. After that visit, or already during it, Orchard is back. Only a script at exactly `/sw.js`, where Orchard has its own, is not sent away but replaced by that one. The stranger's page then stays on screen until the owner loads it again.

What is left:

- **One visit behind such a script.** It has Orchard's own address, so it sees a code that is opened then, and could sign in with it. If it told the browser to keep its script, that can last a day. Whoever opens a link and does not land in Orchard should restart it, which ends every session.
- **A stranger at Orchard's name can end the sign-in in that browser,** on any port. It can overwrite or delete the cookie, or clear everything with the header `Clear-Site-Data`. The owner then needs a new link. It can also set so many large cookies that Orchard refuses every request, also with a new link. Then the owner clears the cookies of `orchard.localhost` in the browser's settings and signs in again.
- **A page can look like Orchard.** Only the address tells them apart.

**Answers carry a proof.** If the Host is gone, another program can take its port. Each run file therefore has a key that the Host derives from its own secret in the data folder. The bridge sends a new nonce with each attempt and believes only an answer with a keyed hash over the method, the path, the call's ID, the nonce, the status and the body. Anything else counts as a lost reply. What is left: such a program still sees the request, with the run's token and what the worker wrote. The token is useless as long as a Host that starts cuts off every earlier run, so keep that rule. The file of a connected tool stays, so a Host that starts writes another token into it before it answers anybody. A socket inside the private folder would hide the request too.

**A link for another terminal.** A Host without a terminal, such as a service, shows no link. `orchard link` makes one for a Host that already runs. The two meet in the `private` folder, which only this person can open: the Host leaves its process number, its port and a random value there, and the command leaves the end of a new code and the hash of that code with the Host's value. The Host takes it once, deletes it, and never accepts one that would live longer than its own. Both take turns through a lock, so an old code never costs a newer one. Nothing listens for this, and reading the folder gives nobody a code. In a temporary folder there is no such link, because the worker of another Orchard may write there. The command refuses to print into anything but a terminal, unless told to.

**A code ends with its Host.** Once a Host is gone, another program can take its port and read the code from a link that somebody opens then. The next Host has another value, so that code is worth nothing. Both files are also gone before a Host has its port and before it gives the port up. If somebody sets the clock back, an unused code can live longer, but never past its Host. That needs nothing more. The command looks right before it prints whether the same Host still runs. If that one ends in the blink after it, or before the link is opened, another program could still get the port and the code, but no Orchard takes that code.

What is left: whoever can **write** into `private` can sign in. That program could already read the Host's key and change the database there. Commands of a check cannot, and neither can those of Codex or anything Antigravity does on a Mac. All of that was tried. For Claude Code we only have its documentation and, on Linux, a try of its sandbox without the tool itself. Antigravity's sandbox on Linux was not tried. [The runner's notes](../../crates/runner/README.md#what-each-tools-sandbox-stops) have the details. No real tool starts while the data is in a temporary folder, because some of them leave those open. The agent tools themselves run as the owner and outside of that sandbox. So does everything that an account with full access runs, as through the [plugin for T3 Code](../../runners/t3-code/README.md).

**Strangers have their own room.** Connections that have not shown a session or a run's token share 32 places, and a new one closes the oldest. The owner and the runs have 96. So no program or web page can lock them out by opening connections. A wrong code never ends the right one. The terminal shows how many there were. They are not slowed down, because a code has 128 random bits and a delay would only hit the owner.

**Stopping.** On Ctrl-C or SIGTERM the Host takes no new connection, ends the event streams and gives changes in progress 5 seconds. It says so if that was not enough.

**Two eras of MCP.** Revision 2026-07-28 dropped the handshake. The two revisions before it need one. The bridge answers both kinds of client. It remembers only whether there was a handshake and whether the run is over.

**A repeat is recognized, and an unknown outcome is called unknown.** The bridge sends one ID for each tool call and repeats it if the reply got lost. A change stores its answer under that ID in its own transaction. The Host gives this answer again, also after the call ended its run. If a reply got lost and there is no stored answer either, the model hears that the call may or may not have happened.

A bridge that starts again has lost its IDs and does not try to keep them. Repeats are then recognized by content:

- A save with the same files and the same handled messages as the last save is that save. The first note stays.
- Equal evidence on one save is one.
- A run asks or finishes once. A later attempt hears that the run has ended and that what came before is kept.
- Repeated feedback stays twice, which is harmless. An answer to a question names the version it is for, so its repeat is outdated.

These rules belong to what is behind the Host. So far only the journeys' stand-in follows them.

**Handled is what the worker says.** A message that a worker names in `handled` is not handed out again, so nobody does it twice. That is no proof that it was done, and the worker may ask or stop right after. So the owner's notes, and the answers for the current approval, stay in the brief as `takenUp` until the owner accepts a result of that worker or a later one. A note from before the current approval, or before earlier work was reopened, says so. If the owner reopens the accepted result, the notes from before it do not come back: they were fulfilled once, and the reopening says what is wrong now. The page shows them before Continue.

**A returned result is the first thing the next worker reads.** If the owner sent back or reopened the newest result of a phase, the brief begins with `returned`: that it happened, and that their note is the order for this run, in the messages or in `takenUp`. It says nothing once a new approval or the reopening of earlier work overtook that. What somebody said also stands before the results of checks in the messages, whatever is older.

**Calls of a run happen in order.** Cancelling a call drops only its answer. The next call waits until the Host has settled it. The bridge and the Host both keep this order, because a bridge can be gone while its last call still runs. A call that is cancelled before its turn does not happen. A change also runs to its end when the client goes away.

**Old settings do not win.** The Lead and the budget name the setting that was on screen and are refused if it changed since.

**Nothing about a run is cached.** It can end at any time, so the list of tools is marked as stale at once, and an ended run lists none.

**The event history is in memory.** It is 256 changes long. An unknown cursor loads everything, so nothing depends on it.

**A small contract checker** instead of a JSON Schema package, which would add about 45 packages for the dozen keywords in use. It runs the same refused examples as the complete validator in [check-contracts.py](../../scripts/check-contracts.py). Replace it if a contract needs more.
