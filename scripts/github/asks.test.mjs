// Guards nothing
// node --test scripts/github/asks.test.mjs
// How few questions to GitHub are enough. GitHub is played here.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { askerOf, FLOOR, pauseOf, readAnswer } from "./asks.mjs";

const HOUR = 3_600_000, MINUTE = 60_000, NOW = Date.UTC(2026, 11, 29);
let folder, answers, asked;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), "orchard-asks-")); answers = {}; asked = []; });
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const head = (status, more) => `HTTP/2.0 ${status}\r\n${Object.entries(more).map(([name, one]) => `${name}: ${one}\r\n`).join("")}\r\n`;
/** `answers` has what GitHub says of each path. Its tag is the text itself. */
function gh(words) {
  const path = words.find(one => !one.startsWith("-") && one !== "api"), known = words.find(one => one.startsWith("If-None-Match: "))?.slice("If-None-Match: ".length);
  const { text, status, ...more } = { text: "[]", left: 4000, ...answers[path] }, tag = `"${text}"`, isSame = known === tag;
  asked.push(isSame ? `${path} free` : path);
  const budget = { "X-Ratelimit-Limit": 5000, "X-Ratelimit-Remaining": more.left, "X-Ratelimit-Reset": NOW / 1000, "X-Ratelimit-Resource": "core" };
  if (status) throw Object.assign(new Error("no"), { stderr: `gh: API rate limit exceeded (HTTP ${status})`, stdout: `${head(`${status} Forbidden`, { ...budget, "Retry-After": 90 })}{"message":"no"}` });
  if (isSame) throw Object.assign(new Error("same"), { stderr: "gh: HTTP 304", stdout: head("304 Not Modified", { Etag: tag, ...budget }) });
  return `${head("200 OK", { Etag: tag, ...budget })}${text}`;
}
const asker = () => askerOf(gh, folder), moment = () => new Promise(done => setTimeout(done, 5));

test("whoever looks again and again does it less often the fewer questions are left, and at the floor not before there are new ones", () => {
  const pause = (left, minutes, chance = 0) => pauseOf(30_000, { left, of: 5000, reset: NOW + minutes * MINUTE }, NOW, chance);
  // As many as the time that is left needs, then half and a tenth of that.
  assert.deepEqual([pause(5000, 60), pause(2750, 30), pause(4000, 10)], [30_000, 30_000, 30_000]);
  assert.deepEqual([pause(2750, 60), pause(950, 60), pause(FLOOR + 1, 60), pause(FLOOR + 1, 1)], [60_000, 120_000, 120_000, 120_000]);
  assert.deepEqual([pause(FLOOR, 40), pause(0, 40), pause(FLOOR, 40, 0.5)], [40 * MINUTE, 40 * MINUTE, 40.5 * MINUTE], "not all in the same moment");
  assert.deepEqual([pause(FLOOR, 0.1), pause(0, -1, 0.5), pauseOf(30_000, {}, NOW)], [30_000, 30_000, 30_000], "nobody knows of a new hour yet, or of any");
});

test("how many questions are left comes from the header of an answer, and only for those of this kind", () => {
  const of = (more, end = "\r\n") => readAnswer(`HTTP/2.0 200 OK\r\n${Object.entries({ "X-Ratelimit-Limit": 5000, "x-ratelimit-remaining": 7, "X-Ratelimit-Reset": 9, ...more }).map(([name, one]) => `${name}: ${one}${end}`).join("")}${end}a\r\n\r\nb`);
  assert.deepEqual(of({ Etag: 'W/"x"' }), { status: 200, tag: 'W/"x"', retryAfter: undefined, body: "a\r\n\r\nb", budget: { left: 7, of: 5000, reset: 9000 } });
  assert.deepEqual(of({}, "\n").budget, { left: 7, of: 5000, reset: 9000 });
  assert.equal(of({ "X-Ratelimit-Resource": "graphql" }).budget, undefined);
  assert.deepEqual([readAnswer("").status, readAnswer("").budget], [NaN, undefined]);
});

test("what did not change is asked with its tag, which costs nothing, and what did is heard at once", () => {
  const one = asker();
  answers.a = { text: '{"at":1}' };
  assert.deepEqual([one.get("a"), one.get("a"), asker().get("a")], [{ at: 1 }, { at: 1 }, { at: 1 }]);
  assert.deepEqual(asked, ["a", "a free", "a free"], "also what another script heard");
  answers.a = { text: '{"at":2}', left: 700 };
  assert.deepEqual([one.get("a"), one.budget()], [{ at: 2 }, { left: 700, of: 5000, reset: NOW }]);
  assert.deepEqual(one.get("a"), { at: 2 });
});

test("of many scripts on one computer that only look, one asks, and nobody hears twice the same", async () => {
  const [one, other, third] = [asker(), asker(), asker()], look = its => its.get("a", { isShared: true }).at;
  for (let at = 1; at < 4; at++) {
    await moment();
    answers.a = { text: `{"at":${at}}` };
    assert.deepEqual([look(one), look(other), look(third)], [at, at, at]);
  }
  assert.equal(asked.length, 3);
  await moment();
  answers.a = { text: '{"at":4}' };
  assert.equal(look(other), 4);
  answers.a = { text: '{"at":4.5}' };
  assert.deepEqual([one.get("a").at, asked.length], [4.5, 5], "whoever starts something asks itself, also if another one just heard");
  assert.deepEqual([look(third), asked.length], [4.5, 5]);
  answers.a = { text: '{"at":4.6}' };
  assert.deepEqual([look(third), asked.length], [4.6, 6], "nobody has asked since it last heard");
  // One that begins later does not trust what was said before it.
  answers.a = { text: '{"at":5}' };
  await moment();
  assert.equal(look(asker()), 5);
});

test("how few are left is known to each that shares an answer", async () => {
  const [one, other] = [asker(), asker()];
  await moment();
  answers.a = { left: 30 };
  one.get("a");
  other.get("a", { isShared: true });
  assert.deepEqual([asked.length, other.budget().left], [1, 30]);
});

test("a broken file, one about something else and an old one are no answer", () => {
  asker().get("a");
  const [name] = readdirSync(folder), file = join(folder, name), text = readFileSync(file, "utf8");
  for (const wrong of ["", text.slice(0, -5), text.replace('"path":"a"', '"path":"b"')]) {
    writeFileSync(file, wrong);
    asker().get("a");
  }
  assert.deepEqual(asked, ["a", "a", "a", "a"]);
  utimesSync(file, new Date(Date.now() - 25 * HOUR), new Date(Date.now() - 25 * HOUR));
  asker();
  assert.deepEqual(readdirSync(folder), []);
});

test("a refusal is no answer, and says how many are left and when to come back", () => {
  const one = asker();
  one.get("a");
  answers.a = { status: 403, left: 0 };
  assert.throws(() => one.get("a"), error => /rate limit/.test(error.stderr) && error.retryAfter === 90);
  assert.deepEqual(one.budget(), { left: 0, of: 5000, reset: NOW });
  answers.a = {};
  assert.deepEqual(one.get("a"), [], "and it takes nothing away from what was known");
  assert.equal(asked.at(-1), "a free");
});

test("an order goes to GitHub each time, and nothing of it is kept", () => {
  const one = asker();
  assert.deepEqual([one.send("--method", "a"), one.send("--method", "a")], [[], []]);
  assert.deepEqual([asked, readdirSync(folder)], [["a", "a"], []]);
});
