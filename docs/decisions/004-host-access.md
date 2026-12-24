# 004 · Two doors into the Host

Decided while building the MVP Host, not yet accepted by Drew. The rules are in the [plan](../proposals/mvp/README.md#rules-this-adds). This records what the plan left open.

**Two sides, one list.** Owner routes start with `/api`, run routes with `/worker`. Each route names who may use it, and the router adds the guard from that, so a route without a guard cannot be written. The [journey](../../journeys/sign-in.rs) reads the same list and tries every wrong credential on every route. A token on the owner side and any sign of a browser on the run side are refused outright.

**A name of its own.** A browser sends a cookie to every port of a name, so any local web server at `localhost` or `127.0.0.1` would receive Orchard's. The owner's side therefore answers only at exactly `http://orchard.localhost:<port>`, and its cookie names no domain, so it stays with that name. At another local name there is only a page that points to the right one. Workers use `127.0.0.1` and nothing else. The Host listens on `127.0.0.1` and `::1` with one port and refuses to start if either is taken, because a browser tries both for the name.

What is left: another local server receives the cookie if the owner opens that server under the same name, `orchard.localhost` with another port. It could then act as the owner. Chrome and curl resolve the name on a Mac without any setting. Safari was not checked.

**Answers carry a proof.** If the Host is gone, another program can take its port. Each run file therefore has a key that the Host derives from its own secret in the data folder. The bridge sends a new nonce with each attempt and believes only an answer with a keyed hash over the method, the path, the call's ID, the nonce, the status and the body. Anything else counts as a lost reply. What is left: such a program still sees the request, with the run's token and what the worker wrote. The token is useless as long as a Host that starts cuts off every earlier run, so keep that rule. A socket inside the private folder would hide the request too.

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

**Calls of a run happen in order.** Cancelling a call drops only its answer. The next call waits until the Host has settled it. The bridge and the Host both keep this order, because a bridge can be gone while its last call still runs. A call that is cancelled before its turn does not happen. A change also runs to its end when the client goes away.

**Old settings do not win.** The Lead and the budget name the setting that was on screen and are refused if it changed since.

**Nothing about a run is cached.** It can end at any time, so the list of tools is marked as stale at once, and an ended run lists none.

**The event history is in memory.** It is 256 changes long. An unknown cursor loads everything, so nothing depends on it.

**A small contract checker** instead of a JSON Schema package, which would add about 45 packages for the dozen keywords in use. It runs the same refused examples as the complete validator in [check-contracts.py](../../scripts/check-contracts.py). Replace it if a contract needs more.
