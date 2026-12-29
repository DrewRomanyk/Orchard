// Guards rights: an address with an odd ID cannot leave its place
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { eventReader } from "../../src/api/events.ts";
import * as paths from "../../src/api/paths.ts";
import { closest, compare, condense } from "../../src/ui/lines.ts";
import { href, parse } from "../../src/ui/route.ts";
import { joinCommand, modelWord, sayBytes, silence, splitCommand, sureSilence } from "../../src/ui/words.ts";

test("events are read the same however the bytes are cut", () => {
  const stream = ': hello\r\n\r\nid: 1\r\ndata: {"a":1}\r\n\r\nevent: x\nid: 2\ndata: one\ndata: two\n\nid: 3\ndata: cut off';
  const expected = [{ id: "1", data: '{"a":1}' }, { name: "x", id: "2", data: "one\ntwo" }];
  for (let size = 1; size <= stream.length; size++) {
    const read = eventReader();
    const got = [];
    for (let i = 0; i < stream.length; i += size) got.push(...read(stream.slice(i, i + size)));
    assert.deepEqual(got, expected, `pieces of ${size}`);
  }
});

test("a comparison rebuilds both texts", () => {
  const words = ["a", "b", "c", "", "d"];
  const text = (seed: number) => Array.from({ length: 12 }, (_, i) => words[(seed * (i + 3) * 7 + i) % 5]).join("\n");
  for (let s = 0; s < 40; s++) {
    const [before, after] = [text(s), text(s * 3 + 1)];
    const lines = compare(before, after);
    assert.equal(lines.filter((l) => l.kind !== "added").map((l) => l.text).join("\n"), before);
    assert.equal(lines.filter((l) => l.kind !== "removed").map((l) => l.text).join("\n"), after);
  }
  const [long, other] = [Array.from({ length: 150_000 }, (_, i) => `a${i}`).join("\n"), Array.from({ length: 150_000 }, (_, i) => `b${i}`).join("\n")];
  const started = performance.now();
  assert.equal(condense(compare(long, other)).length, 300_000);
  assert.ok(performance.now() - started < 1500);
});

test("a condensed comparison keeps the heading above a change", () => {
  const before = ["# Top", "## Acceptance", ..."123456789".split("")].join("\n");
  const rows = condense(compare(before, before.replace("8", "eight")), 1);
  const shown = rows.map((r) => (r.kind === "gap" ? `(${r.lines})` : r.line.text));
  assert.deepEqual(shown, ["(1)", "## Acceptance", "(6)", "7", "8", "eight", "9"]);
});

test("a command becomes a program and its arguments", () => {
  assert.deepEqual(splitCommand(`cargo test  --name "two words" '' a'b c'd`), ["cargo", "test", "--name", "two words", "", "ab cd"]);
  assert.deepEqual(splitCommand("a && b"), ["a", "&&", "b"], "a shell sign is an ordinary word");
  assert.deepEqual(splitCommand("  "), []);
  for (const words of [["sh", "-c", "a && b | c"], ["say", "it's"], ["a", `"both" 'kinds'`, ""], ["--x=1", "\\n"], []]) assert.deepEqual(splitCommand(joinCommand(words)), words);
  assert.equal(joinCommand(["sh", "-c", "bun install && bun test"]), "sh -c 'bun install && bun test'");
});

test("addresses survive odd IDs and cannot leave their place", () => {
  const address = href(["tasks", "a/b?c#d"], { phase: "x&y=z", show: undefined });
  assert.equal(address, "#/tasks/a%2Fb%3Fc%23d?phase=x%26y%3Dz");
  assert.deepEqual(parse(address).path, ["tasks", "a/b?c#d"]);
  assert.equal(parse(address).query.get("phase"), "x&y=z");
  assert.deepEqual(parse("#/tasks/%").path, ["tasks", "%"]);
  assert.deepEqual(parse("#projects//a#b/").path, ["projects", "a#b"]);
  assert.deepEqual(parse("").path, []);
  assert.equal(parse("#/tasks/a?question=why?&of=1234e56").query.get("question"), "why?");
  for (const id of ["..", ".", "", "../session"]) {
    const url = new URL(paths.task(id), "http://orchard");
    assert.match(url.pathname, /^\/api\/tasks\/[^/]+$/, id);
  }
});

/** Name and license of every installed package. pnpm keeps each one in a folder of its own. */
function installed() {
  const all = new URL("../../node_modules/.pnpm/", import.meta.url);
  const licenses = new Map<string, unknown>();
  for (const { name: folder } of readdirSync(all, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
    const beside = new URL(`${folder}/node_modules/`, all);
    if (!existsSync(beside)) continue;
    for (const path of readdirSync(beside).flatMap((name) => name.startsWith("@") ? readdirSync(new URL(`${name}/`, beside)).map((own) => `${name}/${own}`) : [name])) {
      const manifest = new URL(`${path}/package.json`, beside);
      if (!existsSync(manifest)) continue;
      const { name, version, license } = JSON.parse(readFileSync(manifest, "utf8")) as Record<string, unknown>;
      licenses.set(`${name}@${version}`, license);
    }
  }
  return licenses;
}

test("every package has a permissive license", () => {
  // The lockfile names no licenses, so they come from the packages. Only one for another system may be missing.
  const lock = readFileSync(new URL("../../pnpm-lock.yaml", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const listed = lock.split("\npackages:\n")[1]?.split("\nsnapshots:\n")[0] ?? "";
  const entries = listed.split(/^ {2}(?=\S)/m).filter((entry) => entry.trim());
  const licenses = installed();
  const names = entries.map((entry) => /^'?([^':]+)'?:\n/.exec(entry)?.[1] ?? assert.fail(`Not read: ${entry}`));
  assert.ok(names.some((name) => name.startsWith("react@")), "The lockfile was not read");
  entries.forEach((entry, i) => {
    const name = names[i]!;
    if (!licenses.has(name)) return assert.ok(isForAnother(entry), `${name} is not installed`);
    assert.match(String(licenses.get(name) ?? "none"), /^(MIT|Apache-2\.0|ISC|BSD-[23]-Clause|0BSD)$/, name);
  });
});

/** Whether a package in the lockfile is for another system or processor than this one. */
function isForAnother(entry: string) {
  const other = (key: string, own: string) => {
    const wanted = new RegExp(`^ {4}${key}: \\[(.+)\\]$`, "m").exec(entry)?.[1]?.split(", ");
    return wanted !== undefined && !wanted.includes(own);
  };
  // Of two for the same Linux, only the one for its C library is installed.
  return other("os", process.platform) || other("cpu", process.arch) || (process.platform === "linux" && /^ {4}libc:/m.test(entry));
}

test("silence of a tool gets a word after five sure minutes", () => {
  const sign = "2026-12-23T12:00:00Z";
  const after = (seconds: number) => silence(sureSilence(sign, Date.parse(sign) + seconds * 1000));
  // An open page can miss the signs of the last 65 seconds, so these are not counted.
  assert.deepEqual([364, 365, 425, 3664, 3665, 10_864, 10_865].map(after), [undefined, "5 minutes", "6 minutes", "59 minutes", "1 hour", "2 hours", "3 hours"]);
  assert.equal(after(-180), undefined);
  assert.equal(silence(sureSilence("no time", Date.now())), undefined);
});

test("a model that was only asked for is never said to have worked", () => {
  const word = (...models: { name: string; answered: boolean }[]) =>
    modelWord({ generation: 1, accountId: "a", ownLogins: false, startedAt: "", publication: 1, revision: 1, models });
  const [asked, one, two] = [{ name: "one", answered: false }, { name: "one", answered: true }, { name: "two", answered: true }];
  assert.equal(word(), "Model not known");
  assert.equal(word(asked), "Asked for the model one. Nobody said which one answered");
  assert.equal(word(asked, one, two), "Model: one, then two");
  assert.equal(word(asked, two), "Asked for the model one, but two answered");
  const own = { generation: 1, accountId: "a", ownLogins: false, startedAt: "", publication: 1, revision: 1 };
  assert.equal(modelWord(own), undefined);
  assert.equal(modelWord({ ...own, asks: { effort: "high" } }), undefined);
  assert.equal(modelWord({ ...own, asks: { model: "large" } }), "Asked for the model large. Nobody said which one answered");
  // A short name stands for this one.
  assert.equal(modelWord({ ...own, asks: { model: "large" }, models: [two] }), "Model: two");
});

test("the text that has most of another one is found by its lines", () => {
  assert.equal(closest("a\nb\n\nc", ["x\n\n\n", "a\nb\nd", "a\nz"]), 1);
  assert.equal(closest("a", ["x", "y"]), 0);
});

test("room on the disk is said in the unit that one can compare", () => {
  const said = [0, 999_999, 1_000_000, 38_400_000, 999_400_000, 999_600_000, 1_310_000_000, 9_960_000_000, 12_600_000_000, 500_000_000_000].map(sayBytes);
  assert.deepEqual(said, ["less than 1 MB", "less than 1 MB", "1 MB", "38 MB", "999 MB", "1.0 GB", "1.3 GB", "10.0 GB", "13 GB", "500 GB"]);
});
