// Guards rights: only the files named here keep something in the browser
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { known } from "../../src/ui/settings.ts";
import { clock } from "../../src/ui/words.ts";

test("only a choice that is known is taken from what the browser kept", () => {
  assert.deepEqual(
    known('{"scheme":"dark","theme":"lake","states":"blue-orange","text":"large","motion":"reduce","hours":12,"notify":"bare","sends":"interrupt","sidebar":"folded","panel":480,"folded":["pr-1"],"review":"inside","views":{"work":"board","p1":"list"},"tabs":{"tasks/t1":["lead.p1","changes.t1.p2"],"home":[],"work":[1]},"more":1}'),
    { scheme: "dark", theme: "lake", states: "blue-orange", text: "large", motion: "reduce", hours: 12, notify: "bare", sends: "interrupt", sidebar: "folded", panel: 480, folded: ["pr-1"], review: "inside", views: { work: "board" }, tabs: { "tasks/t1": ["lead.p1", "changes.t1.p2"] } },
  );
  assert.deepEqual(known('{"text":"small"}'), { text: "small" });
  const many = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`tasks/t${i}`, ["lead.p1"]]));
  assert.deepEqual(Object.keys(known(JSON.stringify({ tabs: many })).tabs!), Object.keys(many).slice(20), "what is open is kept for the places that changed last");
  for (const theme of ["lake", "stone", "paper", "ink", "dusk", "plum"]) {
    assert.deepEqual(known(JSON.stringify({ theme })), { theme }, theme);
  }
  for (const odd of [
    null, "", "null", "[]", '"dark"', '{"panel":-1}', "{",
    '{"scheme":"system","theme":"sea","states":"standard","text":"huge","motion":"full","hours":"24","notify":true,"sends":"steer","sidebar":true,"panel":"480px","folded":[1],"review":"beside","views":"graph","tabs":"lead.p1"}',
  ]) assert.deepEqual(known(odd), {}, String(odd));
});

test("a time is written in 12 or 24 hours, also around midnight and noon", () => {
  const at = (h: number) => new Date(2026, 6, 25, h, 5);
  const write = (hours: 12 | 24) => [0, 9, 12, 23].map((h) => clock(at(h), hours, at(1)).replace(/\s/g, " ").toLowerCase());
  assert.deepEqual(write(24), ["00:05", "09:05", "12:05", "23:05"]);
  assert.deepEqual(write(12), ["12:05 am", "9:05 am", "12:05 pm", "11:05 pm"]);
  assert.match(clock(at(23), 24, new Date(2026, 6, 26)), /25.*, 23:05$/);
});

test("no other place writes a time by itself or keeps something in the browser", () => {
  const src = new URL("../../src/", import.meta.url);
  const using = (what: RegExp) => readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && what.test(readFileSync(new URL(file, src), "utf8"))).sort();
  assert.deepEqual(using(/toLocale(Time|Date)?String|Intl\.|getHours/), ["ui/words.ts"]);
  assert.deepEqual(using(/\bclock\(.*|import .*\bclock\b/).filter((file) => /import .*\bclock\b/.test(readFileSync(new URL(file, src), "utf8"))), ["screens/Settings.tsx", "ui/settings.ts"]);
  assert.deepEqual(using(/localStorage|sessionStorage|indexedDB/), ["api/kept.ts", "api/key.ts", "ui/look.ts", "ui/settings.ts", "ui/stuck.ts"]);
});
