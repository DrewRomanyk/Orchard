// Guards tap: which answers can still be corrected before a yes
import assert from "node:assert/strict";
import test from "node:test";
import type { Account, HelpRequest, Phase, Publication, Task } from "../../src/api/types.ts";
import { goesOn } from "../../src/screens/answer.ts";
import { accountsChanged, steeredChanged, terms, whoGets, whyFinal } from "../../src/screens/facts.ts";
import { CANNOT } from "../../mock/fates.ts";

test("the Lead's answer can be corrected until its phase is accepted or the design is approved again", () => {
  const why = (status: Phase["status"], approval: number) =>
    whyFinal({ publication: 1 } as HelpRequest, { name: "Build", status, yes: approval } as Phase, { design: { publication: { number: approval } } } as Task);
  for (const status of ["working", "asks", "stopped", "continue", "result"] as const) assert.equal(why(status, 1), undefined);
  assert.match(why("result", 2)!, /newer approval.*Leave the worker a note/);
  assert.match(why("done", 1)!, /To correct it, reopen Build first/);
  // A note would be refused too.
  assert.match(why("done", 2)!, /newer approval.*reopen Build and say what should change/);
});

test("the Lead's answer to an agent that designs is about the brief, and final once a design is approved", () => {
  const why = (status: Phase["status"], yes: number, more: Partial<Task["design"]> = {}) =>
    whyFinal({ publication: 1 } as HelpRequest, { name: "Draft the design", status, yes, designs: true } as Phase, { designing: {}, design: more } as Task);
  assert.equal(why("asks", 1), undefined);
  assert.match(why("asks", 2)!, /^You sent another brief since, so/);
  assert.match(why("done", 1, { publication: { number: 1 } as Publication })!, /You approved a design since/, "both yeses have the number 1 and are not the same");
});

test("that somebody wrote to the agent is news, and that nobody can tell is none", () => {
  const says = (word: "yes" | "unknown") => ({ word, products: ["Omnigent"], plugins: ["omnigent"] });
  assert.equal(steeredChanged(says("unknown"), undefined), undefined);
  assert.equal(steeredChanged(undefined, says("unknown")), undefined);
  for (const was of [undefined, says("unknown")]) assert.match(steeredChanged(was, says("yes"))!, /somebody also wrote/);
  // Of a plugin that this Orchard never knew only the ID is there.
  assert.equal(steeredChanged({ ...says("yes"), products: ["omnigent"] }, says("yes")), undefined);
  const both = { word: "yes" as const, products: ["Omnigent", "T3 Code"], plugins: ["omnigent", "t3-code"] };
  assert.match(steeredChanged(says("yes"), both)!, /somebody also wrote/);
});

test("the first answer of a tool is no change, but everything the owner could rely on is one", () => {
  const asked: Account = {
    id: "a", kind: "codex", cannot: CANNOT, name: "Codex", available: false, asking: true, why: "Orchard is still asking this tool.",
    pays: "Your plan.", billed: "plan", reach: "Its own copy.", budget: "not_set", starts: "balanced",
  };
  const { asking: _, why: __, ...rest } = asked;
  const ready: Account = { ...rest, available: true };
  const missing: Account = { ...rest, why: "It is not installed." };
  const says = "what Codex costs or may do";
  const changed = (was: Account[], now: Account[]) => accountsChanged(was.map(terms), now.map(terms));
  assert.equal(changed([asked], [ready]), undefined);
  assert.equal(changed([asked], [missing]), undefined);
  // Only the tool says whether the plan pays, and whose plan it would be stood there before.
  assert.equal(changed([{ ...asked, billed: "unknown" }], [ready]), undefined);
  assert.equal(changed([ready], [{ ...ready, billed: "by_use" }]), says);
  assert.equal(changed([asked], [{ ...ready, pays: "Your own card." }]), says);
  assert.equal(changed([ready], [missing]), says);
  assert.equal(changed([missing], [ready]), says);
  assert.equal(changed([missing], [{ ...missing, why: "You are signed out." }]), says);
  assert.equal(changed([ready], [asked]), says);
  assert.equal(changed([asked], []), says);
  assert.equal(changed([asked, { ...ready, id: "b", name: "Other" }], [ready, { ...missing, id: "b", name: "Other" }]), "what Other costs or may do");
  assert.equal(changed([{ ...ready, signedIn: "m1" }], [{ ...ready, signedIn: "m2" }]), "who is signed in to Codex");
  assert.equal(changed([asked], [{ ...ready, signedIn: "m1" }]), undefined);
  // What an account that is not chosen costs is read when it is chosen.
  const chosen = (id: string) => accountsChanged([ready, { ...ready, id: "b", name: "Other" }].map(terms), [ready, { ...missing, id: "b", name: "Other" }].map(terms), id);
  assert.deepEqual([chosen("a"), chosen("b"), chosen("")], [undefined, "what Other costs or may do", undefined]);
});

test("nothing goes on by itself on an account of a plugin, whoever is signed in there", () => {
  const phase = { status: "asks", run: { generation: 2, signedIn: "m1" } } as Phase;
  const account = { id: "a", signedIn: "m1" } as Account;
  assert.equal(goesOn(2, phase, account, true), "continues");
  assert.equal(goesOn(2, phase, { ...account, plugin: "t3-code" }, true), "asks");
  const nobody = { status: "asks", run: { generation: 2 } } as Phase;
  assert.equal(goesOn(2, nobody, { id: "a", plugin: "t3-code", runsAs: "Whoever is signed in." } as Account, true), "asks");
});

test("whoever pays, may do more, is signed in or used up is somebody else to the owner's words", () => {
  const account = { id: "a", name: "Codex", pays: "Your plan", reach: "The folder", budget: "no_limit", starts: "ask", available: true, signedIn: "one" } as Account;
  const is = (more: Partial<Account>) => whoGets(terms({ ...account, ...more }));
  assert.equal(is({}), whoGets(terms({ ...account })));
  for (const more of [{ id: "b" }, { pays: "Your key" }, { reach: "Everything" }, { signedIn: "two" }, { available: false, why: "Signed out" }, { limit: { until: "2027-01-01T00:00:00Z", guessed: false } }]) assert.notEqual(is(more), is({}), JSON.stringify(more));
  assert.notEqual(whoGets(undefined), is({}));
  assert.notEqual(whoGets(terms(account), true), whoGets(terms(account), false));
});
