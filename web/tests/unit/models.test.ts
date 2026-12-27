import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultOf, exactName, inFull, isShort, listed, modelName, modelOf, nextAs, realName, takesDefault } from "../../src/talk/models.ts";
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

test("the model that a tool takes by itself is known only from its list, and never for a run that is over", () => {
  assert.equal(defaultOf([{ name: "a" }, { name: "b", isDefault: true }])?.name, "b");
  assert.equal(defaultOf([{ name: "a" }]), undefined);
  assert.equal(defaultOf(undefined), undefined);
  const at = "2026-12-24T10:00:00Z";
  assert.deepEqual([{ next: true } as const, { startedAt: at }, { startedAt: at, endedAt: at }, {}].map(takesDefault), [true, true, false, false]);
});

test("the model that answered counts, then the one that was asked for, and without either nobody knows", () => {
  const asks = { model: "opus", effort: "high" };
  assert.equal(modelOf({ asks, models: [{ name: "b", answered: true }, { name: "a", answered: false }] }), "b");
  assert.equal(modelOf({ asks, models: [{ name: "a", answered: false }] }), "a");
  assert.equal(modelOf({ asks }), "opus");
  assert.equal(modelOf({ asks: { effort: "high" } }), undefined);
  // The next run is not what the last one was, if it is asked for something else.
  const last = { asks, models: [{ name: "claude-opus-5-6", answered: true }] } as Parameters<typeof nextAs>[1];
  assert.equal(modelOf(nextAs({ model: "opus", effort: "high" }, last)), "claude-opus-5-6");
  assert.equal(modelOf(nextAs({ model: "haiku" }, last)), "haiku");
  assert.equal(modelOf(nextAs(undefined, last)), undefined);
  // Another model stepped in, but the next run is asked for the first one again.
  const fell = { asks, models: [{ name: "claude-opus-5-6", answered: false }, { name: "claude-sonnet-5-6", answered: true }] } as Parameters<typeof nextAs>[1];
  assert.equal(modelOf(fell!), "claude-sonnet-5-6");
  assert.equal(modelOf(nextAs(asks, fell)), "claude-opus-5-6");
  // A small model that helped the first one is neither who worked nor who goes on.
  const helped = { asks, models: [{ name: "claude-opus-5-6", answered: true }, { name: "claude-haiku-5-5", answered: true }] } as Parameters<typeof nextAs>[1];
  assert.equal(modelOf(helped!), "claude-opus-5-6");
  assert.equal(modelOf(nextAs(asks, helped)), "claude-opus-5-6");
});

test("a time has its day only if that is not today", () => {
  const now = new Date(2026, 11, 26, 15, 0);
  assert.doesNotMatch(clock(new Date(2026, 11, 26, 9, 5), 24, now), /Dec|26/);
  assert.match(clock(new Date(2026, 11, 25, 9, 5), 24, now), /25.*09:05|Dec.*09:05/);
});
