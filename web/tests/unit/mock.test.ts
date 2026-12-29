// Guards nothing
import assert from "node:assert/strict";
import { createServer, request, type IncomingMessage } from "node:http";
import { duplexPair } from "node:stream";
import { json } from "node:stream/consumers";
import test from "node:test";
import type { AcceptProposal, Proposal, Refusal } from "../../src/api/types.ts";
import { Mock } from "../../mock/server.ts";

type Tap = Omit<AcceptProposal, "requestId">;

/** The owner's tap on the story's list, made of what the page reads. `change` is what is different then. */
async function tap(change: (mock: Mock, tap: Tap) => void): Promise<{ mock: Mock; error: string | undefined; says: string; made: string[] }> {
  const mock = new Mock();
  mock.proposes();
  const server = createServer((req, res) => void mock.handle(req, res));
  // Without a port, because the sandbox of a check allows none.
  const ask = async <T>(path: string, headers: Record<string, string>, body?: object): Promise<{ answer: T; from: IncomingMessage }> => {
    const [near, far] = duplexPair();
    server.emit("connection", far);
    const from = await new Promise<IncomingMessage>((done, fail) => {
      request({ path: `/api${path}`, method: body ? "POST" : "GET", headers, createConnection: () => near }, done).on("error", fail).end(body && JSON.stringify(body));
    });
    return { answer: (await json(from)) as T, from };
  };
  const { answer: { pageKey }, from } = await ask<{ pageKey: string }>("/session", { "x-orchard-page-key": "" }, { code: mock.code });
  const headers = { cookie: from.headers["set-cookie"]![0]!.split(";")[0]!, "x-orchard-page-key": pageKey };
  const path = "/projects/prj-orchard/proposals";
  const [list] = (await ask<Proposal[]>(path, headers)).answer;
  const body: Tap = { proposal: list!.number, base: list!.base, startsFrom: mock.project("prj-orchard").startsFrom, flags: list!.flags, starts: [{ key: "format", accountId: "acc-codex", kind: "codex" }] };
  Object.assign(mock.world.accounts.find(({ id }) => id === "acc-codex")!, { budget: "no_limit" });
  const before = new Set(mock.world.tasks.map(({ id }) => id));
  change(mock, body);
  const { error, message = "" } = (await ask<Partial<Refusal>>(`${path}/accept`, headers, { requestId: "1", ...body })).answer;
  return { mock, error, says: message, made: mock.world.tasks.filter(({ id }) => !before.has(id)).map(({ id }) => id) };
}

const CANNOT = "Nothing was created. “Write a month as CSV” cannot start by itself";
const REFUSED: Record<string, [error: Refusal["error"], says: string, change: (mock: Mock, tap: Tap) => void]> = {
  "an unknown list": ["not_found", "Orchard has no such list.", (_, tap) => (tap.proposal = 99)],
  "a list that was decided": ["outdated", "This has changed", (mock, tap) => {
    mock.world.proposals[0]!.state = "declined";
    mock.world.accounts.find(({ id }) => id === tap.starts[0]!.accountId)!.budget = "not_set";
  }],
  "a list whose project starts from another branch by now": ["outdated", "This has changed", (_, tap) => (tap.startsFrom = "elsewhere")],
  "an unknown line": ["invalid", "This list has no such task", (_, tap) => (tap.starts[0]!.key = "none")],
  "a line named twice": ["invalid", "A task of the list is named twice.", (_, tap) => tap.starts.push(tap.starts[0]!)],
  "a start for a draft": ["blocked", "Nothing was created. “Export button” cannot start by itself, because", (_, tap) => (tap.starts[0]!.key = "button")],
  "an account of a plugin that nobody confirmed": ["blocked", `${CANNOT}. This account cannot be used now.`, (mock) => Object.assign(mock.world.accounts.find(({ id }) => id === "acc-codex")!, { plugin: "t3-code", available: false })],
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

test("the owner can choose an account of a plugin for a task of the list, as in the Host", async () => {
  const { mock, error, says, made } = await tap((mock) => Object.assign(mock.world.accounts.find(({ id }) => id === "acc-codex")!, { plugin: "t3-code" }));
  assert.equal(error, undefined, says);
  assert.equal(made.length, 3);
  assert.ok(made.some((id) => mock.task(id).startsItself?.accountId === "acc-codex"));
});
