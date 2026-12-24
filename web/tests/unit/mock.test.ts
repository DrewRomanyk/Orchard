import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import type { AcceptProposal, Proposal, Refusal } from "../../src/api/types.ts";
import { Mock } from "../../mock/server.ts";

type Tap = Omit<AcceptProposal, "requestId">;

/** The owner's tap on the story's list, made of what the page reads. `change` is what is different then. */
async function tap(change: (mock: Mock, tap: Tap) => void): Promise<{ mock: Mock; error: string | undefined; says: string; made: string[] }> {
  const mock = new Mock();
  mock.proposes();
  const server = createServer((req, res) => void mock.handle(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  try {
    const entry = await fetch(`${url}/session`, { method: "POST", headers: { "x-orchard-page-key": "" }, body: JSON.stringify({ code: mock.code }) });
    const { pageKey } = (await entry.json()) as { pageKey: string };
    const headers = { cookie: entry.headers.get("set-cookie")!.split(";")[0]!, "x-orchard-page-key": pageKey };
    const path = `${url}/projects/prj-orchard/proposals`;
    const [list] = (await (await fetch(path, { headers })).json()) as Proposal[];
    const body: Tap = { proposal: list!.number, base: list!.base, flags: list!.flags, starts: [{ key: "format", accountId: "acc-codex", kind: "codex" }] };
    Object.assign(mock.world.accounts.find(({ id }) => id === "acc-codex")!, { budget: "no_limit" });
    const before = new Set(mock.world.tasks.map(({ id }) => id));
    change(mock, body);
    const answer = await fetch(`${path}/accept`, { method: "POST", headers, body: JSON.stringify({ requestId: "1", ...body }) });
    const { error, message = "" } = (await answer.json()) as Partial<Refusal>;
    return { mock, error, says: message, made: mock.world.tasks.filter(({ id }) => !before.has(id)).map(({ id }) => id) };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const CANNOT = "Nothing was created. “Write a month as CSV” cannot start by itself";
const REFUSED: Record<string, [error: Refusal["error"], says: string, change: (mock: Mock, tap: Tap) => void]> = {
  "an unknown list": ["not_found", "Orchard has no such list.", (_, tap) => (tap.proposal = 99)],
  "a list that was decided": ["outdated", "This has changed", (mock, tap) => {
    mock.world.proposals[0]!.state = "declined";
    mock.world.accounts.find(({ id }) => id === tap.starts[0]!.accountId)!.budget = "not_set";
  }],
  "an unknown line": ["invalid", "This list has no such task", (_, tap) => (tap.starts[0]!.key = "none")],
  "a line named twice": ["invalid", "A task of the list is named twice.", (_, tap) => tap.starts.push(tap.starts[0]!)],
  "a start for a draft": ["blocked", "Nothing was created. “Export button” cannot start by itself, because", (_, tap) => (tap.starts[0]!.key = "button")],
  "an account of a plugin": ["blocked", `${CANNOT} on this account of a plugin`, (mock) => Object.assign(mock.world.accounts.find(({ id }) => id === "acc-codex")!, { plugin: "t3-code" })],
  "an account without a budget": ["blocked", `${CANNOT}. Decide first what Codex may spend.`, (mock) => (mock.world.accounts.find(({ id }) => id === "acc-codex")!.budget = "not_set")],
  "an initiative that is complete": ["blocked", "Nothing was created. “Name the kept edits in the export” cannot go into", (mock) => (mock.initiative("i-handoff").confirmedAt = "2026-12-23T20:00:00Z")],
  "a wait for a dropped task": ["blocked", "Nothing was created. “Export button” waits for “Refuse late saves", (mock) => (mock.task("t-late").stage = "dropped")],
};

for (const [name, [error, says, change]] of Object.entries(REFUSED)) {
  test(`the mock refuses ${name} and creates nothing, as the Host does`, async () => {
    const done = await tap(change);
    assert.equal(done.error, error, done.says);
    assert.ok(done.says.startsWith(says), done.says);
    assert.deepEqual(done.made, []);
  });
}

test("the mock makes every task of the list with its flag", async () => {
  const { mock, error, says, made } = await tap(() => undefined);
  assert.equal(error, undefined, says);
  assert.deepEqual(made.map((id) => mock.task(id).plan.flag), [undefined, undefined, "export"]);
});
