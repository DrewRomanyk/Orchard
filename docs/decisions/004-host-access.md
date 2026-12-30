# 004 · Two doors into the Host, and a window

Decided while building the MVP Host, not yet accepted by Drew.

## Who gets in

- **The owner** signs in with a code of 128 random bits that the Host prints only to its terminal. It works once, for 10 minutes. Sessions are in memory only, so each start of Orchard ends them.
- **A run** has a random token for one space, phase and generation. It reaches `orchard mcp` through a private file, never through arguments or the environment, which other processes can read. The Host keeps its hash.
- **Two sides, one list.** Owner routes start with `/api`, run routes with `/worker`. Each route names who may use it, and the router adds the guard from that. The [journey](../../journeys/sign-in.rs) tries every wrong credential on every route. Every request needs the exact local name and port, every change also the exact origin, and any sign of a browser on the run side is refused.
- **Strangers have their own room.** Connections without a session or a token share 32 places, and a new one closes the oldest. The owner and the runs have 96. A wrong code never ends the right one.

**Orchard answers the owner only at `http://orchard.localhost:<port>`.** A browser sends a cookie to every port of a name, so any local server at `localhost` would receive Orchard's. The Host listens on `127.0.0.1` and `::1` and refuses to start if either is taken, because a browser tries both.

**The cookie is only half of a session.** The page of any local server can send its tab to `orchard.localhost` with its own port, and then gets the cookie. This was tried in Chrome and in WebKit. So signing in also gives the page a key, once. The page keeps it in `localStorage`, which belongs to the name and the port, and sends it as `X-Orchard-Page-Key` with every request. One half without the other is a stranger. Only the tab in which the owner signs out throws the key away: any other one can still read the old key after the next one came, and would delete that. So a dead key can stay until the next sign-in. Whoever shows both halves of a session that the owner signed out of hears that they did, so a page whose answer got lost can still take their words out of the browser. The Host remembers this only for the last few, in memory, and no longer than the session would have lasted. If the cookie is gone already, one half is not enough to hear it, and the words stay. If the Host started again since that tap, the page that sent it still takes along what stands in the browser and in its own tab, and other tabs keep what they show, because nobody knows whether the Host got it. Whoever writes on after a lost answer keeps that on the page, though the browser keeps none of it once they are signed out. The Host also numbers the sessions by when they began, because what is written in a later one stays, and a browser that was emptied or is full cannot say which came first. The number is the computer's time, so only a clock that is set back between two starts of the Host can turn the order around. If the browser stores nothing, the page works until it loads again.

**A service worker that a stranger left behind is sent away.** While Orchard is off, another program can take its port and leave a script that answers in place of Orchard's page. An error would let it stay, so the Host answers with one that removes itself.

**A link for another terminal.** `orchard link` makes one for a Host that already runs, such as a service. The two meet in the `private` folder. The code ends with its Host, because another program could take the port after it. In a temporary folder there is no such link.

What is left:

- One visit behind such a script can see a code that is opened then. Whoever opens a link and does not land in Orchard should restart it.
- A stranger at Orchard's name can end the sign-in in that browser, or set so many cookies that Orchard refuses every request. Then the owner clears the cookies of `orchard.localhost`.
- A page can look like Orchard. Only the address tells them apart.
- **Whoever can write into `private` can sign in.** That program could already read the Host's key and change the database. Commands of a check cannot, and neither can those of the agent tools, as far as [that was tried](../../crates/runner/README.md#what-each-tools-sandbox-stops). For Claude Code that was only read and, on Linux, tried without the tool itself. Antigravity's sandbox on Linux was not tried. The tools themselves, and everything that an account with full access runs, are outside of that sandbox. No real tool starts while the data is in a temporary folder.

## A window to look through

A tool that the owner connects, such as a conversation in Claude Code, can [read what needs them and leave drafts](../../contracts/reader/README.md). It is no role of a run, because each new tool for a run would then need somebody to think of it. It has routes of its own under `/reader`.

**A tool may write something down, and only the owner makes work of it.** An idea often comes up outside of Orchard, and copying it by hand loses half of it. A tool never decides in the owner's name and starts nothing.

- **A draft has a table of its own.** A Lead that starts for a question also reads the messages that wait for it, so a draft among them would reach it without any tap. The owner's tap gives it to a Lead with a message, and only then can a run read it.
- **Leaving drafts is a tap of its own, off at first.** Whoever connected a tool was told that it can only read.

The risks, and what is done about each:

- **A worker writes its own next task.** This is the main one: the tool reads what workers wrote, and a worker can ask it for a draft with more freedom or money than the owner meant. A filter would promise more than it holds. So no tap accepts a draft from a list, hidden characters are spelled out, and what it says about Money, Permissions, Personal data and Release stands beside its title at the prompt, where one tap shows all of it before anything is sent. The page never says that a draft is harmless. The Lead gets it as text from outside, and the task still needs the owner's yes to exactly its design. **The Lead cannot reword it unnoticed:** its list names the draft and Orchard fills in the text, or the owner sees the difference.
- **Where it comes from gets lost after the tap.** So the task says for good which tool wrote its first text, also to its workers and to a Lead with a question of such a worker.
- **Tools talk to each other through drafts.** So no tool can read one, its own neither.

## A lost answer, a repeat and a stranger

**Answers to a run carry a proof.** If the Host is gone, another program can take its port. So the bridge sends a new nonce with each attempt and believes only an answer with a keyed hash over the call and the body. Such a program still sees the request with the run's token. **The token is useless as long as a Host that starts cuts off every earlier run, so keep that rule.** The file of a connected tool gets another token at each start.

**A repeat is recognized, and an unknown outcome is called unknown.** The bridge sends one ID for each call, and a change stores its answer under it in its own transaction. If a reply got lost and there is no stored answer, the model hears that the call may or may not have happened. A Host that is stopped in the middle of a call says nothing about it, because the bridge would believe that and not ask the next one. A bridge that starts again has lost its IDs. Then the content tells: the same save, the same evidence or a second finish counts once.

**Calls of a run happen in order,** in the bridge and in the Host. A change runs to its end when the client goes away.

**The bridge speaks both eras of MCP,** because revision 2026-07-28 dropped the handshake that the two before it need.

## What a worker hears

- **Handled is what the worker says,** and no proof. So the owner's notes and answers stay in the brief as `takenUp` until the owner accepts a result of that worker or a later one.
- **A returned result is the first thing the next worker reads,** as `returned`, unless a new approval overtook it. The same place says when Orchard sent the work back by itself, and that no person wrote that.

**A small contract checker** takes the place of a JSON Schema package with about 45 packages for a dozen keywords. It runs the same refused examples as [check-contracts.py](../../scripts/check-contracts.py). Replace it if a contract needs more.
