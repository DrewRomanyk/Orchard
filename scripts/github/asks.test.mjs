// Guards nothing
// node --test scripts/github/asks.test.mjs
// How few questions to GitHub are enough. GitHub is played here.
import assert from "node:assert/strict";
import { closeSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { askerOf, FLOOR, patientOf, pauseOf, readAnswer } from "./asks.mjs";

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
  const budget = { "X-Ratelimit-Limit": 5000, "X-Ratelimit-Remaining": more.left, "X-Ratelimit-Reset": more.reset > 0 ? Math.round(more.reset / 1000) : more.reset ?? NOW / 1000, "X-Ratelimit-Resource": "core" };
  if (more.date) budget.Date = new Date(more.date).toUTCString();
  if (status) throw Object.assign(new Error("no"), { stderr: status === 404 ? "gh: Not Found (HTTP 404)" : status === 429 ? "gh: Too Many Requests (HTTP 429)" : `gh: API rate limit exceeded (HTTP ${status})`, stdout: `${head(`${status} No`, { ...budget, ...(more.retry !== "" && { "Retry-After": more.retry ?? 90 }) })}{"message":"no"}` });
  if (isSame) throw Object.assign(new Error("same"), { stderr: "gh: HTTP 304", stdout: head("304 Not Modified", { ...(!more.hasNoTag && { Etag: tag }), ...budget }) });
  return `${head("200 OK", { ...(!more.hasNoTag && { Etag: tag }), ...budget })}${text}`;
}
const asker = () => askerOf(gh, folder);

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
  assert.deepEqual(of({ Etag: 'W/"x"' }), { status: 200, tag: 'W/"x"', at: NaN, retryAfter: undefined, body: "a\r\n\r\nb", budget: { left: 7, of: 5000, reset: 9000 } });
  assert.deepEqual(of({}, "\n").budget, { left: 7, of: 5000, reset: 9000 });
  assert.equal(of({ "X-Ratelimit-Resource": "graphql" }).budget, undefined);
  assert.deepEqual([readAnswer("").status, readAnswer("").budget], [NaN, undefined]);
  assert.deepEqual([of({ "Retry-After": 90 }).retryAfter, of({ "Retry-After": "Tue, 29 Dec 2026 14:46:11 GMT" }).retryAfter, of({ Date: "Tue, 29 Dec 2026 14:46:11 GMT" }).at], [90, undefined, Date.UTC(2026, 11, 29, 14, 46, 11)]);
  for (const name of ["X-Ratelimit-Limit", "x-ratelimit-remaining", "X-Ratelimit-Reset"]) assert.equal(of({ [name]: "soon" }).budget, undefined, name);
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

test("of many scripts on one computer that only look, one asks, and nobody hears twice the same", ({ mock }) => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const [one, other, third] = [asker(), asker(), asker()], look = its => its.get("a", { maxAge: 30_000 }).at;
  for (let at = 1; at < 4; at++) {
    mock.timers.tick(1000);
    answers.a = { text: `{"at":${at}}` };
    assert.deepEqual([look(one), look(other), look(third)], [at, at, at]);
  }
  assert.equal(asked.length, 3);
  mock.timers.tick(1000);
  answers.a = { text: '{"at":4}' };
  assert.equal(look(other), 4);
  answers.a = { text: '{"at":4.5}' };
  mock.timers.tick(1000);
  assert.deepEqual([one.get("a").at, asked.length], [4.5, 5], "whoever starts something asks itself, also if another one just heard");
  assert.deepEqual([look(third), asked.length], [4.5, 5]);
  answers.a = { text: '{"at":4.6}' };
  assert.deepEqual([look(third), asked.length], [4.6, 6], "nobody has asked since it last heard");
});

test("what another script heard is no answer once it is older than whoever looks allows, counted from the question", ({ mock }) => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  answers.a = { text: '{"at":1}' };
  // The answer took ten seconds.
  askerOf((words) => { const said = gh(words); mock.timers.tick(10_000); return said; }, folder).get("a");
  answers.a = { text: '{"at":2}' };
  mock.timers.tick(19_999);
  assert.equal(asker().get("a", { maxAge: 30_000 }).at, 1);
  mock.timers.tick(1);
  assert.equal(asker().get("a", { maxAge: 30_000 }).at, 2);
  mock.timers.setTime(Date.now() - HOUR);
  answers.a = { text: '{"at":3}' };
  assert.equal(asker().get("a", { maxAge: 30_000 }).at, 3, "nothing comes from later than now");
});

test("how few are left is known to each that shares an answer, and no hour lasts longer than one", () => {
  const [one, other] = [asker(), asker()];
  answers.a = { left: 30 };
  one.get("a");
  other.get("a", { maxAge: 30_000 });
  assert.deepEqual([asked.length, other.budget().left], [1, 30]);
  answers.a = { left: 30, reset: Date.now() + 10 * HOUR };
  one.get("a");
  assert(one.budget().reset <= Date.now() + HOUR);
  answers.a = { left: 20, reset: "soon" };
  one.get("a");
  assert.equal(one.budget().left, 30, "half an answer about it is none");
});

test("how long an hour of GitHub still lasts goes by GitHub's clock", ({ mock }) => {
  mock.timers.enable({ apis: ["Date"], now: NOW });
  const one = asker();
  // The clock here is two hours fast, and then ten hours slow.
  for (const wrong of [-2, 10]) {
    answers.a = { left: 30, date: NOW + wrong * HOUR, reset: NOW + wrong * HOUR + 20 * MINUTE };
    one.get("a");
    assert.equal(one.budget().reset, NOW + 20 * MINUTE);
  }
});

test("an answer counts as heard from its question, so what another script asked while it came is news", ({ mock }) => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  answers.a = { text: '{"at":1}' };
  let newer;
  const slow = askerOf((words) => {
    const said = gh(words);
    mock.timers.tick(5000);
    if (answers.a.text === '{"at":1}') {
      answers.a = { text: '{"at":2}' };
      asker().get("a");
      newer = readFileSync(join(folder, readdirSync(folder)[0]));
    }
    mock.timers.tick(5000);
    return said;
  }, folder);
  slow.get("a");
  // The other script publishes the answer it got while the first was waiting.
  writeFileSync(join(folder, readdirSync(folder)[0]), newer);
  const before = asked.length;
  assert.deepEqual([slow.get("a", { maxAge: 30_000 }).at, asked.length], [2, before]);
});

test("copies of two repositories hear nothing from each other", () => {
  askerOf(gh, folder, "one").get("a");
  askerOf(gh, folder, "other").get("a", { maxAge: 30_000 });
  assert.deepEqual(asked, ["a", "a"]);
});

test("an answer without a tag is kept without one, and one that did not change keeps its own", () => {
  const one = asker();
  one.get("a");
  answers.a = { hasNoTag: true };
  assert.deepEqual([one.get("a"), one.get("a"), one.get("a")], [[], [], []]);
  answers.a = { text: '{"at":2}', hasNoTag: true };
  assert.deepEqual([one.get("a"), one.get("a")], [{ at: 2 }, { at: 2 }]);
  answers.a = { text: "[]" };
  assert.deepEqual(one.get("a"), []);
  assert.deepEqual(asked, ["a", "a free", "a free", "a free", "a", "a", "a"]);
});

test("whoever reads a kept answer while a new one comes reads one of them whole", () => {
  const one = asker();
  one.get("a");
  const [name] = readdirSync(folder), file = join(folder, name), text = readFileSync(file, "utf8"), reads = openSync(file);
  answers.a = { text: '{"at":2}' };
  one.get("a");
  assert.equal(readFileSync(reads, "utf8"), text);
  closeSync(reads);
  assert.notEqual(readFileSync(file, "utf8"), text);
  assert.deepEqual(readdirSync(folder), [name]);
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

/** Nobody waits here. It says how long each pause was. */
function patient(mock) {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const paused = [], lives = [];
  return { paused, lives, ...patientOf(asker(), { every: 30_000, meanwhile: () => lives.push(1), pause: async (ms) => { paused.push(ms); mock.timers.tick(ms); } }) };
}
const sum = all => all.reduce((one, other) => one + other, 0);

test("whoever is refused comes back when GitHub says so, or when there are new questions, and gives up after an hour and a bit", async ({ mock }) => {
  const its = patient(mock);
  answers.a = { status: 403, left: 20 };
  const first = its.answered(one => { if (its.paused.length > 0) answers.a = {}; return one.get("a"); });
  assert.deepEqual([await first, sum(its.paused)], [[], 90_000]);
  its.paused.length = 0;
  answers.a = { status: 429, left: 0, reset: Date.now() + 40 * MINUTE };
  await its.answered(one => { if (its.paused.length > 0) answers.a = {}; return one.get("a"); });
  assert(Math.abs(sum(its.paused) - 40 * MINUTE) < 2000, `${sum(its.paused)}`);
  its.paused.length = 0;
  answers.a = { status: 429, left: 20 };
  await assert.rejects(its.answered(one => one.get("a")), /no/);
  assert(sum(its.paused) > HOUR && sum(its.paused) < 75 * MINUTE, `${sum(its.paused)}`);
});

test("setting the clock back during a rest cannot cost a second hour before an order", async ({ mock }) => {
  mock.timers.enable({ apis: ["Date"], now: NOW });
  answers.a = { left: 20, reset: NOW + 40 * MINUTE };
  const one = asker();
  one.get("a");
  let waited = 0;
  const hub = patientOf(one, { every: 30_000, pause: async ms => {
    if (!waited) mock.timers.setTime(NOW - 5 * HOUR);
    mock.timers.tick(ms);
    waited += ms;
  } });
  await hub.untilNext();
  await hub.questions();
  assert(waited >= HOUR && waited <= HOUR + MINUTE, String(waited));
});

test("no word of GitHub and no clock makes a pause vanish or last longer than an hour", async ({ mock }) => {
  const its = patient(mock), of = async (more) => {
    its.paused.length = its.lives.length = 0;
    answers.a = { status: 403, left: 20, ...more };
    await its.answered(one => { if (its.paused.length > 0) answers.a = {}; return one.get("a"); });
    return sum(its.paused);
  };
  assert.deepEqual([await of({ retry: "" }), await of({ retry: "Tue, 29 Dec 2026 14:46:11 GMT" }), await of({ retry: 0 }), await of({ retry: 100_000 })], [MINUTE, MINUTE, MINUTE, HOUR]);
  assert.deepEqual([Math.max(...its.paused), its.lives.length], [30_000, 120], "in short ones, each with a sign of life");
  // Somebody sets the clock back by ten hours while it rests at the floor.
  answers.a = { left: 20, reset: Date.now() + 20 * MINUTE };
  await its.answered(one => one.get("a"));
  its.paused.length = 0;
  mock.timers.setTime(Date.now() - 10 * HOUR);
  await its.untilNext();
  assert(sum(its.paused) >= HOUR && sum(its.paused) < 64 * MINUTE, `${sum(its.paused)}`);
});

test("after a pause all of a question is asked again, because until then its first answers can be old", async ({ mock }) => {
  const its = patient(mock);
  answers.a = { text: "1" };
  answers.b = { status: 403, left: 20 };
  assert.deepEqual(await its.answered((one) => {
    if (its.paused.length > 0) { answers.a = { text: "2" }; answers.b = { text: "3" }; }
    return [one.get("a"), one.get("b")];
  }), [2, 3]);
});

test("what is not there is asked once, and a log that is not there yet again after a while", async ({ mock }) => {
  const its = patient(mock);
  answers.a = { status: 404 };
  await assert.rejects(its.answered(one => one.get("a")), /no/);
  assert.equal(asked.length, 1);
  await assert.rejects(its.answered(one => one.get("a"), true), /no/);
  assert.equal(asked.length, 6);
});

test("one question inside of another is not asked again and again by both", async ({ mock }) => {
  const its = patient(mock);
  let asks = 0;
  await assert.rejects(its.answered(() => its.answered(() => { asks++; throw Object.assign(new Error("no"), { stderr: "HTTP 502" }); })), /no/);
  assert.equal(asks, 5);
});
