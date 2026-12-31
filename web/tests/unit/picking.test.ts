// Guards tap: a tap asks for the exact model
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Account, LeftOf, Models, WhatIsLeft } from "../../src/api/types.ts";
import { CANNOT } from "../../mock/fates.ts";
import { effortsFor, favoriteRow, fits, isChosen, isListed, isModelName, rowsOf, search, shareOf, taken, type Row } from "../../src/screens/picking.ts";

const account = (id: string, kind: Account["kind"], more: Partial<Account> = {}): Account => ({ id, kind, name: id, available: true, pays: "", billed: kind === "stand_in" ? "nobody" : "plan", reach: "", budget: "no_limit", starts: "balanced", cannot: CANNOT, ...more });
const [codex, claude, standIn] = [account("Codex", "codex"), account("Claude Code", "claude"), account("Stand-in", "stand_in")];
const list = (...models: Models["models"]): Models => ({ models });
const says = (rows: Row[]) => rows.map((one) => one.says);
const row = (rows: Row[], name: string) => rows.find((one) => one.says === name)!;

const OPUS = { name: "opus", title: "Opus", standsFor: "claude-opus-5-6", efforts: ["low", "max"] };
const HAIKU = { name: "claude-haiku-5-5", efforts: [] };

test("a line has the real name of its model, and that the tool chooses only where nobody names what it takes", () => {
  assert.deepEqual(says(rowsOf(claude, list(OPUS, HAIKU))), ["Claude Code chooses the model", "Opus 5.6", "Haiku 5.5"]);
  assert.deepEqual(says(rowsOf(claude, list({ ...OPUS, isDefault: true }, HAIKU))), ["Opus 5.6", "Haiku 5.5"]);
  assert.deepEqual(says(rowsOf(claude, undefined)), ["Claude Code chooses the model"]);
  assert.deepEqual(says(rowsOf(standIn, undefined)), ["Stand-in"]);
});

test("a tap asks for the exact model, and for the effort only if that model has it", () => {
  const rows = rowsOf(claude, list(OPUS, HAIKU));
  assert.deepEqual(taken(row(rows, "Opus 5.6"), { effort: "max" }), { accountId: "Claude Code", asks: { model: "claude-opus-5-6", effort: "max" } });
  assert.deepEqual(taken(row(rows, "Haiku 5.5"), { effort: "max" }), { accountId: "Claude Code", asks: { model: "claude-haiku-5-5" } });
  // Nobody said which efforts it has, so none is taken for granted.
  assert.deepEqual(taken(rowsOf(codex, list({ name: "gpt-next" }))[1]!, { model: "x", effort: "low" }), { accountId: "Codex", asks: { model: "gpt-next" } });
  assert.deepEqual(taken(rows[0]!, { model: "x", effort: "max" }), { accountId: "Claude Code" });
});

test("the line of what is chosen is marked, by either of its names, and never the one of another account", () => {
  const rows = rowsOf(claude, list({ ...OPUS, isDefault: true }, HAIKU));
  const marked = (chosen: Parameters<typeof isChosen>[1]) => says(rows.filter((one) => isChosen(one, chosen)));
  assert.deepEqual(marked({ accountId: "Claude Code", asks: { model: "opus" } }), ["Opus 5.6"]);
  assert.deepEqual(marked({ accountId: "Claude Code", asks: { model: "claude-opus-5-6" } }), ["Opus 5.6"]);
  assert.deepEqual(marked({ accountId: "Claude Code", asks: { effort: "low" } }), ["Opus 5.6"]);
  assert.deepEqual(marked({ accountId: "Claude Code", asks: { model: "opus-4" } }), []);
  assert.deepEqual(marked({ accountId: "Codex", asks: { model: "opus" } }), []);
  assert.deepEqual(marked(undefined), []);
});

test("a line that names an effort is only marked with that one", () => {
  const [opus] = rowsOf(claude, list(OPUS)).filter(({ model }) => model !== undefined);
  const marked = (effort: string | null, asked?: string) => isChosen({ ...opus!, effort }, { accountId: "Claude Code", asks: { model: "opus", ...(asked !== undefined && { effort: asked }) } });
  assert.deepEqual([marked("max", "max"), marked("max", "low"), marked("max"), marked(null, "low"), marked(null)], [true, false, false, false, true]);
});

test("a favorite that is gone keeps its line and cannot be taken, and nothing stands in for it", () => {
  const gone = favoriteRow({ accountId: "Claude Code", model: "claude-opus-4-1" }, claude, list(OPUS, HAIKU), false);
  assert.deepEqual([gone.says, gone.off, gone.mark], ["Opus 4.1", "Not listed now", "claude-opus-4-1"]);
  assert.equal(favoriteRow({ accountId: "Claude Code", model: "opus" }, claude, undefined, true).off, "Asking…");
  // A tool that has no list for anybody decides itself.
  assert.equal(favoriteRow({ accountId: "Claude Code", model: "opus" }, claude, list(), false).off, undefined);
  assert.equal(favoriteRow({ accountId: "Claude Code", model: "opus" }, claude, list(OPUS), false).model, "claude-opus-5-6");
});

test("only the efforts of that model are offered, and else it is said that nobody told them", () => {
  assert.deepEqual(effortsFor({ model: "opus" }, list(OPUS, HAIKU)), { efforts: ["low", "max"], sure: true });
  assert.deepEqual(effortsFor({ model: "claude-haiku-5-5" }, list(OPUS, HAIKU)), { efforts: [], sure: true });
  assert.deepEqual(effortsFor({}, list(OPUS, { ...HAIKU, isDefault: true })), { efforts: [], sure: true });
  assert.deepEqual(effortsFor({ model: "gone" }, list(OPUS)), { efforts: ["low", "medium", "high"], sure: false });
});

test("a model or an effort counts as gone only if the tool said which ones it has", () => {
  const offered = list(OPUS, HAIKU);
  assert.deepEqual([{}, { model: "opus" }, { model: "opus", effort: "max" }].map((asks) => isListed(asks, offered)), [true, true, true]);
  assert.deepEqual([{ model: "opus-4" }, { model: "opus", effort: "high" }, { model: "claude-haiku-5-5", effort: "low" }].map((asks) => isListed(asks, offered)), [false, false, false]);
  assert.deepEqual([undefined, list()].map((one) => isListed({ model: "opus-4", effort: "high" }, one)), [true, true]);
});

test("a search forgives a small mistake in a word and none in a version", () => {
  const yes: [string, string][] = [["opus", "Opus 5.6"], ["opsu", "Opus 5.6"], ["ops", "Opus 5.6"], ["sonet", "Sonnet 5.6"], ["claude haku", "Haiku 5.5 Claude Code"], ["gpt5", "GPT-5.5"], ["GPT 5.5", "GPT-5.5"], ["gemni", "Gemini 3.1 Pro"], ["", "Opus"]];
  const no: [string, string][] = [["opus 5.5", "Opus 5.6"], ["4.6", "Opus 5.6"], ["sonnet", "Opus 5.6"], ["xo", "Opus 5.6"], ["gemini opus", "Opus 5.6 Claude Code"]];
  for (const [query, text] of yes) assert.notEqual(fits(query, text), undefined, `“${query}” finds “${text}”`);
  for (const [query, text] of no) assert.equal(fits(query, text), undefined, `“${query}” does not find “${text}”`);
  // What fits as it is written is not mixed with what nearly does.
  const rows = rowsOf(codex, list({ name: "gpt-mini" }, { name: "gpt-mina" }));
  assert.deepEqual(says(search("mini", rows)), ["gpt-mini"]);
  assert.deepEqual(says(search("minx", rows)), ["gpt-mini", "gpt-mina"]);
});

test("the name of a model is a word that no tool can take for an option", () => {
  for (const name of ["gpt-next", "acme/opus:1", "opus[1m]"]) assert.ok(isModelName(name), name);
  for (const name of ["", "--sandbox", "two words", "ünique", "x".repeat(201)]) assert.ok(!isModelName(name), name);
});

test("what is left is the tool's number, or that nobody knows it", () => {
  const now = Date.parse("2026-12-24T21:31:00Z");
  const left = (...limits: LeftOf[]): WhatIsLeft => ({ limits, more: false, reading: false, readAt: "2026-12-24T21:30:00Z" });
  const [line] = rowsOf(codex, list({ name: "gpt-large" })).slice(1);
  const share = (what: WhatIsLeft | undefined, one = line!, refused = false) => shareOf(one, what, refused, now);
  assert.deepEqual(share(left({ name: "Five hours", left: 64 }, { name: "Weekly", left: 12 })), { is: "left", left: 12 });
  assert.deepEqual(share(left({ name: "Weekly", left: 0, resets: "2026-12-29T01:42:00Z" })), { is: "used_up", until: "2026-12-29T01:42:00Z" });
  assert.deepEqual(share(left({ name: "Weekly", left: 0 })), { is: "used_up" });
  assert.deepEqual(share(left({ key: "weekly", used: "100", total: "100", unit: "%" })), { is: "unknown" });
  assert.deepEqual(share(left({}, { name: "Weekly", left: 0, usedUp: false })), { is: "left", left: 0, fraction: true });
  assert.deepEqual(share(left()), { is: "unknown" });
  assert.deepEqual(share({ limits: [], more: false, reading: false, why: "No." }), { is: "unknown" });
  assert.deepEqual(share({ limits: [], more: false, reading: true }), { is: "asking" });
  assert.deepEqual([share(undefined), share(undefined, line, true)], [{ is: "asking" }, { is: "unknown" }]);
  const of = (more: Partial<Account>) => shareOf({ ...line!, account: { ...codex, ...more } }, left({ name: "Weekly", left: 12 }), false, now);
  assert.deepEqual(of({ limit: { until: "2026-12-29T01:42:00Z", guessed: true } }), { is: "used_up", until: "2026-12-29T01:42:00Z", probably: true });
  assert.deepEqual(of({ billed: "by_use", limit: { until: "2026-12-29T01:42:00Z", guessed: false } }), { is: "used_up", until: "2026-12-29T01:42:00Z" });
  assert.deepEqual(of({ billed: "by_use" }), { is: "by_use" });
  assert.deepEqual(of({ available: false }), { is: "unknown" });
  assert.deepEqual(shareOf(rowsOf(standIn, undefined)[0]!, undefined, false, now), { is: "free" });

  // Groups of models: each line has the one of its own, and one that nobody can place says whose number it is.
  const groups = left({ name: "Weekly", left: 30, of: "Gemini models" }, { name: "Weekly", left: 80, of: "Claude models" });
  const google = rowsOf(account("Antigravity", "antigravity"), list({ name: "gemini-3.1-pro" }, { name: "odd" }));
  assert.deepEqual(share(groups, row(google, "Gemini 3.1 Pro")), { is: "left", left: 30 });
  assert.deepEqual(share(groups, row(google, "odd")), { is: "left", left: 30, of: "Gemini models" });
  // A group that is used up says nothing for certain about a model that nobody can place.
  assert.deepEqual(share(left({ name: "Weekly", left: 0, of: "Gemini models" }), row(google, "odd")), { is: "left", left: 0, of: "Gemini models" });
});
