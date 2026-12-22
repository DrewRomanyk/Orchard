# 004 · Two doors into the Host

Decided while building the MVP Host, not yet accepted by Drew. The rules are in the [plan](../proposals/mvp/README.md#rules-this-adds). This records what the plan left open.

**Two sides, one list.** Owner routes start with `/api`, run routes with `/worker`. Each route names who may use it, and the router adds the guard from that, so a route without a guard cannot be written. The [journey](../../journeys/sign-in.rs) reads the same list and tries every wrong credential on every route. A token on the owner side and any sign of a browser on the run side are refused outright.

**Cookies are not separated by port.** A browser sends Orchard's cookie to every local web server on the same name, whatever its port. Such a server could then act as the owner, because `GET /api/session` also gives out the CSRF token. A web page cannot do this, only a program that listens on this computer and that the owner opens in the same browser. A worker in the planned sandbox has no network, so it cannot listen. Closing this needs a change of the contract: a second secret in the page's own storage, which browsers do separate by port. Do that before Orchard runs next to programs the owner does not trust.

**The bridge does not check who answers.** If the Host is gone and another program takes its port, that program sees the run's token and could answer the worker with made-up text. It cannot use the token, because a Host that starts cuts off every earlier run. A socket inside the private folder would close this.

**Two eras of MCP.** Revision 2026-07-28 dropped the handshake. The two revisions before it need one. The bridge answers both kinds of client. It remembers only whether there was a handshake and whether the run is over.

**Calls carry an ID.** The bridge sends one ID for each tool call and repeats it if the reply got lost. The Host's operations must recognize it. A change also runs to its end when the client goes away.

**The event history is in memory.** It is 256 changes long. An unknown cursor loads everything, so nothing depends on it.

**A small contract checker** instead of a JSON Schema package, which would add about 45 packages for the dozen keywords in use. It runs the same refused examples as the complete validator in [check-contracts.py](../../scripts/check-contracts.py). Replace it if a contract needs more.
