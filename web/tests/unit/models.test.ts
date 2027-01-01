// Guards tap: which model a tap asks for
import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultOf, exactName, goesOnAs, inFull, isGone, isSameAgent, isShort, listed, modelName, type LastRun, modelOf, nextAs, realName, takesDefault } from "../../src/talk/models.ts";
import { clock } from "../../src/ui/words.ts";

test("a model has the name that people read, and one that nobody knows stays as it is", () => {
  const names = {
    "claude-opus-5-6": "Opus 5.6", "claude-haiku-5-5-20260701": "Haiku 5.5", "claude-opus-4-20250514": "Opus 4", "claude-3-5-sonnet-20241022": "Sonnet 3.5",
    "claude-opus-4-6[1m]": "Opus 4.6 (1M)", opus: "Opus", "gpt-5.5": "GPT-5.5", "gpt-6.2-sol": "GPT-6.2 Sol", "gpt-5.1-codex-max": "GPT-5.1 Codex Max", "gemini-3.1-pro": "Gemini 3.1 Pro",
    "gpt-large": "gpt-large", "qwen3:32b": "qwen3:32b", "acme/claude-opus-5-6": "acme/claude-opus-5-6", "claude-opus-5-6-x": "claude-opus-5-6-x", "": "",
  };
  for (const [id, name] of Object.entries(names)) assert.equal(modelName(id), name);
});

test("a short name says which model it stands for, if the tool's list does", () => {
  const list = [{ name: "opus", standsFor: "claude-opus-5-6" }, { name: "sonnet" }];
  assert.deepEqual([inFull("opus", list), inFull("opus", undefined), inFull("sonnet", list)], ["Opus 5.6", "Opus", "Sonnet"]);
});

test("a model of a list has its real name, and the tool's own one beside it only if two are called the same", () => {
  const opus = { name: "opus", title: "Opus", standsFor: "claude-opus-5-6" }, bare = { name: "gpt-next" }, titled = { name: "x-1", title: "Extra" };
  assert.deepEqual([opus, bare, titled].map((one) => realName(one, [opus, bare, titled])), ["Opus 5.6", "gpt-next", "Extra"]);
  const twin = { name: "opus-old", title: "Opus 5.6" };
  assert.deepEqual([opus, twin].map((one) => realName(one, [opus, twin])), ["Opus 5.6 (opus)", "Opus 5.6 (opus-old)"]);
});

test("what is asked for is the full name, unless two lines have the same one", () => {
  const opus = { name: "opus", standsFor: "claude-opus-5-6" }, full = { name: "claude-opus-5-6" }, fast = { name: "opus-fast", standsFor: "claude-opus-5-6" };
  assert.equal(exactName(opus, [opus]), "claude-opus-5-6");
  assert.equal(exactName(full, [full]), "claude-opus-5-6");
  assert.deepEqual([opus, fast].map((one) => exactName(one, [opus, fast])), ["opus", "opus-fast"]);
  assert.equal(exactName(opus, [opus, full]), "opus");
  assert.deepEqual(["opus", "claude-opus-5-6", "gone", undefined].map((name) => listed(name, [opus])?.name), ["opus", "opus", undefined, undefined]);
  assert.deepEqual(["opus", "sonnet[1m]", "claude-opus-5-6", "gpt-5"].map(isShort), [true, true, false, false]);
});

test("the model that a tool takes by itself is known only from its list", () => {
  assert.equal(defaultOf([{ name: "a" }, { name: "b", isDefault: true }])?.name, "b");
  assert.equal(defaultOf([{ name: "a" }]), undefined);
  assert.equal(defaultOf(undefined), undefined);
});

test("the model that answered counts, then the one that was asked for, and without either nobody knows", () => {
  const asks = { model: "opus", effort: "high" };
  assert.equal(modelOf({ asks, models: [{ name: "b", answered: true }, { name: "a", answered: false }] }), "b");
  assert.equal(modelOf({ asks, models: [{ name: "a", answered: false }] }), "a");
  assert.equal(modelOf({ asks }), "opus");
  assert.equal(modelOf({ asks: { effort: "high" } }), undefined);
  // Another model stepped in, and the last one that answered is the one at work.
  assert.equal(modelOf({ asks, models: [{ name: "claude-opus-5-6", answered: false }, { name: "claude-sonnet-5-6", answered: true }] }), "claude-sonnet-5-6");
  assert.equal(modelOf({ asks, models: [{ name: "claude-opus-5-6", answered: true }, { name: "claude-haiku-5-5", answered: true }] }), "claude-haiku-5-5");
  // The tool can take another model for the same short name by now, so what the last run had says nothing about the next one.
  assert.deepEqual([modelOf(nextAs(asks)), modelOf(nextAs({ effort: "high" })), modelOf(nextAs(undefined))], ["opus", undefined, undefined]);
});

test("the agent that goes on keeps its model, and only another model or account ends that", () => {
  // What answered in the last run says nothing about that. The Host does.
  const run = { accountId: "a", models: [{ name: "claude-sonnet-5-6", answered: true }], model: "claude-opus-5-6" } as LastRun;
  assert.equal(modelOf(goesOnAs(undefined, run)), "claude-opus-5-6", "also one that its tool took by itself");
  assert.equal(modelOf(goesOnAs({ effort: "low" }, run)), "claude-opus-5-6");
  assert.equal(modelOf(goesOnAs({ model: "opus" }, { ...run, asks: { model: "opus" } })), "claude-opus-5-6", "the same conversation keeps the full name behind a short choice");
  const lost = { ...run, model: undefined, asks: { model: "opus" } };
  assert.equal(isSameAgent(lost, "a", { model: "claude-opus-5-6" }), true);
  assert.equal(isSameAgent(lost, "b", { model: "claude-opus-5-6" }), false);
  const unknown = goesOnAs(undefined, { ...run, model: undefined });
  assert.deepEqual([modelOf(unknown), unknown.keeps, takesDefault(unknown)], [undefined, true, false], "nobody may call that the default");
  assert.deepEqual([isSameAgent(run, "a", undefined), isSameAgent(run, "a", { effort: "low" }), isSameAgent(run, "a", { model: "opus" }), isSameAgent(run, "b", undefined)], [true, true, false, false]);
  // The page asks for it by its full name, so that nobody else can take its place. The Host has the same rule.
  assert.deepEqual([isSameAgent(run, "a", { model: "claude-opus-5-6" }), isSameAgent(run, "a", { model: "claude-sonnet-5-6" }), isSameAgent(run, "b", { model: "claude-opus-5-6" })], [true, false, false]);
  assert.equal(isSameAgent({ ...run, asks: { model: "opus" } }, "a", undefined), false, "nobody knows what the tool takes by itself then");
});

test("only a run that takes the default now is told its name", () => {
  const at = "2026-12-26T10:00:00Z";
  assert.deepEqual([takesDefault(nextAs(undefined)), takesDefault({ startedAt: at }), takesDefault({})], [true, true, false]);
  assert.equal(takesDefault({ startedAt: at, endedAt: at }), false, "the default can have been another one then");
});

test("a model is gone only if a full list does not have it", () => {
  const models = [{ name: "opus", standsFor: "claude-opus-5-6" }];
  assert.deepEqual([isGone("claude-opus-5-5", { models }), isGone("opus", { models }), isGone("claude-opus-5-6", { models })], [true, false, false]);
  // Nobody knows it then.
  assert.deepEqual([isGone("x", { models: [] }), isGone("x", undefined), isGone(undefined, { models })], [false, false, false]);
});

test("a time has its day only if that is not today", () => {
  const now = new Date(2026, 11, 26, 15, 0);
  assert.doesNotMatch(clock(new Date(2026, 11, 26, 9, 5), 24, now), /Dec|26/);
  assert.match(clock(new Date(2026, 11, 25, 9, 5), 24, now), /25.*09:05|Dec.*09:05/);
});
