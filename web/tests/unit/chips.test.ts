// Guards leaves: words of others never pass for what Orchard says
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ArtifactField, ArtifactSummary } from "../../src/api/types.ts";
import { addresses } from "../../src/text/inert.ts";
import { artifactAt, besideTask, inOneLine, keyOf, ofArtifact, ofThread, openableAddress, ownAt, ticketOf, verifiedAddress } from "../../src/ui/chips.ts";

const PULL = "https://github.example/orchard/orchard/pull/482";
const field = (name: string, value: string | boolean): ArtifactField => ({ name, title: name, type: typeof value === "boolean" ? "yes_no" : "text", value });
const thing = (more: Partial<ArtifactSummary> = {}): ArtifactSummary =>
  ({ id: "a1", kindId: "k", kind: "Pull request", icon: "pull_request", title: "Show who pays", link: PULL, state: "known", fields: [field("state", "open"), field("draft", false)], links: [{ id: "l", taskId: "t1", confirmed: true }], ...more }) as unknown as ArtifactSummary;
const ticket = (more: Partial<ArtifactSummary> = {}) =>
  thing({ kind: "Jira issue", icon: "ticket", title: "WEB-142: Members call", link: "https://team.example/browse/WEB-142", fields: [field("key", "WEB-142"), field("status", "In review")], ...more });

test("an address in a text is found with what its author called it, and the rest stays as it was", () => {
  const found = (text: string) => addresses(text).filter((one) => typeof one !== "string").map(({ url, label }) => [url, label]);
  assert.deepEqual(found(`See ${PULL}.`), [[PULL, undefined]]);
  assert.deepEqual(found(`(${PULL}), then`), [[PULL, undefined]]);
  assert.deepEqual(found(`<${PULL}>`), [[PULL, undefined]]);
  assert.deepEqual(found(`[Merged](${PULL}) and https://x.example/a_(b)`), [[PULL, "Merged"], ["https://x.example/a_(b)", undefined]]);
  assert.deepEqual(found(`![pixel](${PULL})`).map(([, label]) => label), [undefined], "a picture gives no name");
  assert.deepEqual(found("javascript:alert(1) data:text/html,x file:///etc/passwd ftp://x.example"), []);
  for (const text of [`See ${PULL}.`, `a [b](${PULL}) c <${PULL}> d`, "nothing", `(${PULL})`, `**${PULL}**`]) {
    assert.equal(addresses(text).map((one) => (typeof one === "string" ? one : one.raw)).join(""), text);
  }
});

test("a long text without an end is read once and not again from each of its signs", () => {
  for (const end of [".", ")", "*", "]"]) {
    const began = performance.now();
    assert.equal(addresses(`${PULL}${end.repeat(200_000)}x ${PULL}${end.repeat(200_000)}`).length > 1, true);
    assert.ok(performance.now() - began < 1000, `${end} took ${Math.round(performance.now() - began)} ms`);
  }
});

test("only the very same address is the thing that Orchard knows", () => {
  const all = [thing()];
  assert.equal(artifactAt(PULL, all)?.id, "a1");
  assert.equal(artifactAt(PULL, [...all, thing({ id: "other" })]), undefined);
  assert.equal(artifactAt(PULL + "\n", all), undefined);
  assert.equal(artifactAt(PULL + "/", all)?.id, "a1");
  assert.equal(artifactAt(PULL.replace("github.example", "GitHub.Example"), all)?.id, "a1", "a host has no case");
  for (const other of [
    PULL + "/files", PULL + "#comment-1", PULL + "?x=1", PULL + "1", PULL.replace("https", "http"), PULL.replace("github.example", "github.example.evil.example"),
    PULL.replace("github.example", "github.example@evil.example"), PULL.replace("https://", "https://github.example@"), PULL.replace("https://", "https://me:pw@"),
    PULL.replace("github", "gіthub"), PULL.replace("/orchard/", "/Orchard/"), "javascript:alert(1)", "not an address", "",
  ]) assert.equal(artifactAt(other, all), undefined, other);
  assert.equal(artifactAt(PULL, [thing({ id: "old", state: "gone" }), thing({ id: "new" })])?.id, "new", "what can be read comes first");
  assert.equal(artifactAt("javascript:alert(1)", [thing({ link: "javascript:alert(1)" })]), undefined);
});

test("a task or a thread counts only at this Orchard and only by its own page", () => {
  const here = "http://127.0.0.1:4777/";
  assert.deepEqual(ownAt(here + "#/tasks/t1", here), { is: "task", id: "t1" });
  assert.deepEqual(ownAt(here + "#/threads/h1", here), { is: "thread", id: "h1" });
  for (const other of [
    "http://127.0.0.1:4778/#/tasks/t1", "https://127.0.0.1:4777/#/tasks/t1", "http://localhost:4777/#/tasks/t1", "http://me@127.0.0.1:4777/#/tasks/t1", here + "?x=1#/tasks/t1",
    here + "#/tasks/t1?panel=lead.p1", here + "#/tasks/t1/more", here + "#/tasks", here + "#/projects/p1", here,
  ]) assert.equal(ownAt(other, here), undefined, other);
});

test("a chip says what Orchard read, with the state before a title that could look like one", () => {
  assert.deepEqual(ofArtifact(thing({ title: "Merged, approved" })), { thing: "Pull request", name: "#482", title: "Merged, approved", state: { word: "Open", tone: "working" }, address: PULL });
  assert.equal(inOneLine(ofArtifact(thing({ title: "Merged, approved" }))), "Pull request #482, Open: Merged, approved");
  const state = (...fields: ArtifactField[]) => ofArtifact(thing({ fields })).state;
  assert.deepEqual(state(field("state", "open"), field("draft", true)), { word: "Draft" });
  assert.deepEqual(state(field("state", "merged")), { word: "Merged", tone: "good" });
  assert.deepEqual(state(field("state", "closed")), { word: "Closed", tone: "bad" });
  assert.equal(state(), undefined, "nothing is guessed");
  assert.deepEqual(ofArtifact(ticket()), { thing: "Ticket", name: "WEB-142", title: "Members call", state: { word: "In review" }, address: "https://team.example/browse/WEB-142" });
});

test("what cannot be read now is not said as if it still held, and keeps its openable address", () => {
  for (const [state, word] of [["gone", "Gone"], ["new", "Not read yet"], ["unknown", "Cannot be read now"]] as const) {
    const words = ofArtifact(thing({ state, fields: [field("state", "merged")] }));
    assert.deepEqual(words.state, { word });
    assert.equal(words.address, PULL);
  }
});

test("outside addresses keep their spelling", () => {
  const file = new URL("../../../contracts/artifact/addresses.json", import.meta.url);
  const cases = JSON.parse(readFileSync(file, "utf8")) as [string, boolean][];
  for (const [address, offered] of cases) assert.equal(openableAddress(address), offered ? address : undefined, address);
});

test("only an exact http or https address without hidden signs or credentials can be opened", () => {
  for (const good of [PULL, "http://127.0.0.1:4777/path?a=1#b", "https://example.com", "https://GitHub.Example/a/b"]) {
    assert.equal(openableAddress(good), good, good);
  }
  for (const bad of [
    undefined, "", "javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "ftp://example.com/a",
    "/Users/you/shop/flags.json", "not a url",
    "https://github.example@evil.example/pr/1", "https://user:pass@evil.example/pr/1",
    ` ${PULL}`, `${PULL} `, `${PULL}\n`, "https://example.com/a b", "https://good.example\\@evil.example",
    "https://example.com/\u202e284/llup", "https://example.com/\u200bpr", "https://example.com/\u200dpr",
    "https://example.com/\ufeffpr", "https://example.com/\u00adpr",
  ]) {
    assert.equal(openableAddress(bad), undefined, String(bad));
  }
  assert.equal(ofArtifact(thing({ link: "https://example.com/\u202e284" })).address, undefined);
});

test("words of a tracker bring no other place, no hidden signs and no endless name", () => {
  assert.equal(ofArtifact(thing({ link: "javascript:alert(1)" })).address, undefined);
  const named = PULL.replace("https://", "https://github.example@evil.example/");
  assert.equal(ofArtifact(thing({ link: named })).address, undefined, "a name before the host looks like the host");
  assert.equal(artifactAt(named, [thing({ link: named })]), undefined);
  assert.equal(keyOf(ticket({ fields: [field("key", "WEB 1, Done")] })), undefined);
  assert.equal(keyOf(ticket({ fields: [field("key", "W".repeat(60))] })), undefined);
  assert.equal(keyOf(thing({ fields: [field("key", "WEB-1")] })), undefined, "only a ticket has one");
  assert.equal(ofArtifact(ticket({ fields: [field("status", "Do\u202ene")] })).state?.word, "Done");
  assert.equal(ofArtifact(ticket({ fields: [field("status", "x".repeat(200))] })).state?.word.length, 40);
});

test("a thread is called by its beginning, whole signs only", () => {
  assert.deepEqual(ofThread({ begins: "Short" }, "x"), { thing: "Thread", name: "Short", address: "x" });
  const long = "👋🏽 ".repeat(30);
  const { name, title } = ofThread({ begins: long }, "x");
  assert.equal(title, long);
  assert.doesNotMatch(name, /[\ud800-\udbff](?![\udc00-\udfff])/);
});

test("a ticket stands before a task only once the owner knows of it", () => {
  assert.equal(ticketOf("t1", [thing(), ticket()])?.icon, "ticket");
  assert.equal(ticketOf("t1", [ticket({ links: [{ id: "l", taskId: "t1", confirmed: false }] as never })]), undefined);
  assert.equal(ticketOf("t2", [ticket()]), undefined);
  assert.equal(ticketOf(undefined, [ticket()]), undefined);
});

test("it opens beside the task that it is shown for, or else one that the owner linked", () => {
  const links = [{ taskId: "t1", confirmed: false }, { taskId: "t2", confirmed: true }] as never;
  assert.equal(besideTask({ id: "a1", links }, "t1"), "artifact.t1.a1");
  assert.equal(besideTask({ id: "a1", links }), "artifact.t2.a1");
  assert.equal(besideTask({ id: "a1", links: [] }), undefined);
  const shared = thing({ links: ["t1", "t2"].map((taskId) => ({ ...thing().links[0]!, taskId })) });
  assert.equal(besideTask(shared), undefined);
  assert.equal(besideTask(shared, "t2"), "artifact.t2.a1");
});

test("only the exact address of the built-in object can stand without its full text", () => {
  const place = "github.example/acme/shop";
  const link = `https://${place}/pull/12`;
  const pull = { kindId: "orchard/pull-request", place, theirs: "acme/shop#12", link };
  assert.equal(verifiedAddress(pull), link);
  for (const other of [{ link: link + "?next=elsewhere" }, { theirs: "acme/shop#1" }, { kindId: "custom" }, { place: "github.example/acme" }]) {
    assert.equal(verifiedAddress({ ...pull, ...other }), undefined);
  }
  const deployment = `https://${place}/deployments/live`;
  assert.equal(verifiedAddress({ kindId: "orchard/deployment", place, theirs: place + "/live", link: deployment }), deployment);
});
