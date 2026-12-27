import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultOf, goesOnAs, inFull, isSameAgent, modelName, type LastRun, modelOf, nextAs, takesDefault } from "../../src/talk/models.ts";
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
  // Nobody chose one, so the tool takes its default, and that can have changed.
  assert.equal(modelOf(nextAs(undefined, { ...last, asks: undefined } as unknown as typeof last)), undefined);
  assert.equal(modelOf(nextAs({ effort: "high" }, { ...last!, asks: { effort: "high" } })), undefined);
  // Another model stepped in, but the next run is asked for the first one again.
  const fell = { asks, models: [{ name: "claude-opus-5-6", answered: false }, { name: "claude-sonnet-5-6", answered: true }] } as Parameters<typeof nextAs>[1];
  assert.equal(modelOf(fell!), "claude-sonnet-5-6");
  assert.equal(modelOf(nextAs(asks, fell)), "claude-opus-5-6");
});

test("the agent that goes on keeps its model, and only another model or account ends that", () => {
  // What answered in the last run says nothing about that. The Host does.
  const run = { accountId: "a", models: [{ name: "claude-sonnet-5-6", answered: true }], model: "claude-opus-5-6" } as LastRun;
  assert.equal(modelOf(goesOnAs(undefined, run)), "claude-opus-5-6", "also one that its tool took by itself");
  assert.equal(modelOf(goesOnAs({ effort: "low" }, run)), "claude-opus-5-6");
  const unknown = goesOnAs(undefined, { ...run, model: undefined });
  assert.deepEqual([modelOf(unknown), unknown.keeps, takesDefault(unknown)], [undefined, true, false], "nobody may call that the default");
  assert.deepEqual([isSameAgent(run, "a", undefined), isSameAgent(run, "a", { effort: "low" }), isSameAgent(run, "a", { model: "opus" }), isSameAgent(run, "b", undefined)], [true, true, false, false]);
});

test("the default has the name that the tool's list gives it, and only a run that takes it now is told so", () => {
  const list = [{ name: "haiku" }, { name: "opus", standsFor: "claude-opus-5-6", isDefault: true }];
  assert.deepEqual([defaultOf(list), defaultOf([{ name: "gpt-6.2-sol", isDefault: true }]), defaultOf([{ name: "opus" }]), defaultOf(undefined)], ["Opus 5.6", "GPT-6.2 Sol", undefined, undefined]);
  const at = "2026-12-26T10:00:00Z";
  assert.equal(takesDefault(nextAs(undefined, undefined)), true);
  assert.equal(takesDefault({ startedAt: at }), true);
  assert.equal(takesDefault({ startedAt: at, endedAt: at }), false, "the default can have been another one then");
  assert.equal(takesDefault({}), false);
});

test("a time has its day only if that is not today", () => {
  const now = new Date(2026, 11, 26, 15, 0);
  assert.doesNotMatch(clock(new Date(2026, 11, 26, 9, 5), 24, now), /Dec|26/);
  assert.match(clock(new Date(2026, 11, 25, 9, 5), 24, now), /25.*09:05|Dec.*09:05/);
});
