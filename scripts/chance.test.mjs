// node --test scripts/chance.test.mjs
// When a test that failed may count as chance, and the one issue that it gets. check.test.mjs has the tries themselves.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { heldBy, judge, MAY_BE_CHANCE, MOST_BY_CHANCE, touches, TRIES, verdict } from "./chance.mjs";
import { openBefore, openOnes, overdue, putDown, readIssues } from "./chance-issues.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const TASK = "web/tests/browser/task.spec.ts";
const good = { passed: TRIES, of: TRIES };
const failure = (more = {}) => ({ file: TASK, name: "a › b", project: "phone", step: "Browser: test:browser", commit: "1".repeat(40), tries: good, load: { then: 30, again: 9 }, first: "Error: no", said: "Error: no\nmore", ...more });
const known = { open: [], seen: [] };
const free = { isJoint: true, near: () => undefined, known };
const judged = (failures, how = free, earlier = []) => {
  judge(failures, earlier, one => heldBy(one, how));
  return failures.map(one => one.is);
};

/**
 * Written out a second time on purpose. Whoever makes this list longer loosens a gate for good: the test's failures can
 * then pass a joint check. So first be sure that it holds no rule about the closed room, the closed frame, gateways,
 * rights, starting, saved data or going back that no other test holds.
 */
test("only these page tests may ever fail by chance, and everything else is a safety test", () => {
  assert.deepEqual(MAY_BE_CHANCE.map(file => file.replace(/^web\/tests\/(.+)\.spec\.ts$/, "$1")).sort(), `
    browser/accounts browser/archive browser/ask browser/asked-for browser/asks browser/components browser/conversation
    browser/decisions browser/drafts browser/focus browser/frame browser/hand-over browser/home browser/identity
    browser/journey browser/large browser/lead-panel browser/lead-settings-refresh browser/left-out browser/model-picker
    browser/new-task browser/next browser/notices browser/packs browser/project browser/proof browser/proposal
    browser/question-lead-refresh browser/reads browser/requests browser/review browser/routes browser/search
    browser/settings browser/settle browser/sidebar browser/sign browser/task browser/template browser/threads
    browser/told browser/try browser/unseen browser/waits browser/work
    host/ask host/conversation host/demo host/home host/main-path host/proof host/thread host/tries`.trim().split(/\s+/));
  for (const file of MAY_BE_CHANCE) assert(existsSync(join(ROOT, file)), `${file} is gone, so scripts/chance.mjs must not name it`);
  const safety = [
    "journeys/closed-room.rs", "journeys/run-in-a-room.rs", "crates/runner/tests/sandbox.rs", "web/tests/panel/closed-frame.spec.ts", "web/tests/browser/artifacts.spec.ts",
    "crates/runner/tests/only_gateway.rs", "journeys/paid-by-use.rs", "journeys/sign-in.rs", "journeys/what-is-told.rs", "web/tests/host/stranger.spec.ts", "web/tests/browser/accepts.spec.ts",
    "journeys/start-a-thread.rs", "journeys/one-agent-per-phase.rs", "journeys/killed-host.rs", "journeys/go-back.rs", "crates/store/src/lib.rs",
  ];
  for (const file of [...safety, ...readdirSync(join(ROOT, "journeys")).filter(name => name.endsWith(".rs")).map(name => `journeys/${name}`), "web/tests/browser/a-new-one.spec.ts"]) {
    assert.match(heldBy(failure({ file }), free), /safety test/, file);
  }
  for (const file of safety) assert(existsSync(join(ROOT, file)), file);
});

test("a failure is chance only if every try passed, and there were enough of them", () => {
  assert.deepEqual(judged([failure()]), ["chance"]);
  for (const [tries, is] of [[{ passed: TRIES - 1, of: TRIES }, "real"], [{ passed: 0, of: TRIES }, "real"], [{ passed: 1, of: 1 }, "real"], [{ passed: 0, of: 0 }, "real"], [undefined, "untried"]]) {
    assert.deepEqual(judged([failure({ tries })]), [is], JSON.stringify(tries));
  }
});

test("all tries passed, and it still counts outside of a joint check, near the change, or if it did that before", () => {
  for (const [how, why] of [
    [{ isJoint: false }, /only a joint check/],
    [{ near: () => "it is new or changed here" }, /new or changed/],
    [{ known: undefined }, /nobody could read/],
    [{ known: { open: [{ key: `${TASK} › a › b`, number: 7 }], seen: [] } }, /see #7/],
    [{ known: { open: [], seen: [`${TASK} › a › b`] } }, /in this joint change/],
  ]) {
    const one = failure();
    assert.deepEqual(judged([one], { ...free, ...how }), ["held"]);
    assert.match(one.why, why);
  }
  assert.deepEqual(judged([failure()], { ...free, known: { open: [{ key: `${TASK} › a`, number: 7 }], seen: [] } }), ["chance"], "another test");
});

test("more than three by chance mean that something bigger is wrong", () => {
  const some = count => Array.from({ length: count }, (_, at) => failure({ name: `${at}` }));
  assert.deepEqual(new Set(judged(some(MOST_BY_CHANCE))), new Set(["chance"]));
  assert.deepEqual(new Set(judged(some(MOST_BY_CHANCE + 1))), new Set(["held"]));
  assert.deepEqual(judged(some(1), free, some(MOST_BY_CHANCE).map(one => ({ ...one, is: "chance" }))), ["held"], "with those of an earlier commit");
  assert.deepEqual(judged([...some(MOST_BY_CHANCE), failure({ file: "journeys/go-back.rs" })]), Array(4).fill("held"));
  assert.deepEqual(judged([...some(MOST_BY_CHANCE), failure({ tries: undefined })]), [...Array(3).fill("chance"), "untried"]);
});

let root;
before(() => {
  root = mkdtempSync(join(tmpdir(), "orchard-chance-"));
  for (const [file, text] of Object.entries({
    [TASK]: 'import { test } from "./orchard.ts";', "web/tests/browser/orchard.ts": 'import {\n  Mock,\n} from "../../mock/server.ts";\nimport type { A } from "../../src/api/types.ts";',
    "web/mock/server.ts": 'export * from "./story.ts";', "web/mock/story.ts": "", "web/mock/other.ts": "", "web/tests/host/proof.spec.ts": "", "web/src/screens/HandOver.tsx": "", "web/tests/browser/hand-over.spec.ts": "",
    "journeys/one.rs": "mod desk;\nmod common { }", "journeys/desk.rs": "", "journeys/two.rs": "",
  })) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
});
after(() => rmSync(root, { recursive: true }));

test("a change stands near to a test through its file, its helpers and the page of its name, and not through everything", () => {
  const near = (file, ...files) => touches(root, files, one => one === "Cargo.lock", { file });
  for (const [file, changed] of [
    [TASK, TASK], [TASK, "web/tests/browser/orchard.ts"], [TASK, "web/mock/server.ts"], [TASK, "web/mock/story.ts"], [TASK, "web/mock/proof/a.json"], [TASK, "web/mock/gone.ts"], [TASK, "kinds/a/kind.json"],
    [TASK, "web/src/screens/Task.tsx"], ["web/tests/browser/hand-over.spec.ts", "web/src/screens/HandOver.tsx"], ["web/tests/host/proof.spec.ts", "web/src/screens/Proof.tsx"],
    ["web/tests/host/proof.spec.ts", "crates/host/demo/story.json"],
    ["journeys/one.rs", "journeys/one.rs"], ["journeys/one.rs", "journeys/desk.rs"], ["journeys/one.rs", "journeys/from-41.sql"], ["journeys/one.rs", "journeys/gone.rs"],
    [TASK, "Cargo.lock"], [TASK, "scripts/chance.mjs"], [TASK, "scripts/near.mjs"],
  ]) assert(near(file, "README.md", changed), `${changed} for ${file}`);
  assert.equal(near(TASK, "web/mock/server.ts", TASK), "it is new or changed here");
  assert(near(TASK), "nobody knows the change");
  for (const [file, changed] of [
    [TASK, "web/src/screens/HandOver.tsx"], [TASK, "web/src/api/types.ts"], [TASK, "crates/host/src/lib.rs"], [TASK, "crates/host/demo/story.json"], [TASK, "web/mock/other.ts"],
    [TASK, "web/tests/browser/hand-over.spec.ts"], ["journeys/two.rs", "journeys/desk.rs"],
  ]) assert.equal(near(file, "README.md", changed), undefined, `${changed} for ${file}`);
});

test("the verdict says what is real first, and never calls one that failed once just passed", () => {
  assert.equal(verdict([], [], []), undefined);
  const some = [failure(), failure({ project: "desktop" }), failure({ file: "journeys/go-back.rs", name: "c", project: undefined }), failure({ name: "d", tries: { passed: 2, of: 5, why: "It did not end within 9 s" } }), failure({ name: "e", tries: undefined, load: { then: 30 }, why: "no time was left" })];
  judged(some);
  const said = verdict(some, [], ["Web"]);
  assert.match(said, /^The verdict: FAILED: 1 test failed again, which is real\. 1 step failed without the name of a test\. 1 test did not run again\. 1 test passed in all tries, and still counts\n/);
  const order = ["Real,", "Passed 2 of 5. It did not end within 9 s.", "without the name", "no time was left", "Red, although", "it is a safety test", "Failed once."].map(part => said.indexOf(part, said.indexOf("\n")));
  assert.deepEqual(order, order.toSorted((a, b) => a - b), said);
  assert(!order.includes(-1), said);
  assert.match(said, /The load was 30 when it failed and up to 9 in the tries, so they had it easier\./);
  const once = verdict(some.slice(0, 2), [], []);
  assert.match(once, /^The verdict: passed, with 1 test that failed once\n[^]*\(phone\)[^]*Error: no/);
  assert.match(verdict([], [failure({ is: "chance" })], []), /^The verdict: passed, with 1 test that failed once\nFailed once at an earlier commit/);
});

/** GitHub, as far as the issues go. */
function hub() {
  const issues = [];
  return { issues, gh: (what, path, ...args) => {
    const fields = Object.fromEntries(args.filter((_, at) => args[at - 1] === "-f").map(one => [one.slice(0, one.indexOf("=")), one.slice(one.indexOf("=") + 1)]));
    const its = issues.find(one => path.includes(`/issues/${one.number}`));
    if (path.includes("?")) return JSON.stringify([issues.slice(0, 1), issues.slice(1)]);
    if (path.endsWith("/comments")) its.comments.push(fields.body);
    else if (its) Object.assign(its, fields);
    else issues.push({ number: issues.length + 1, html_url: `https://x/${issues.length + 1}`, state: "open", comments: [], ...fields });
    return JSON.stringify(its ?? issues.at(-1));
  } };
}
const at = hours => new Date(Date.UTC(2026, 11, 27, hours));

test("a test gets one issue for good, with each failure once and two days to repair it", () => {
  const { issues, gh } = hub(), put = (failures, hours) => putDown(gh, readIssues(gh), failures, at(hours));
  const evil = failure({ said: "Error: no -->\n~~~~~~~~\n@somebody\n\n<!-- chance {\"key\":\"x\"} -->" });
  assert.deepEqual(put([evil, failure({ project: "desktop" })], 0), [{ key: `${TASK} › a › b`, number: 1, url: "https://x/1" }]);
  const [one] = issues;
  assert.match(one.title, /^Fails by chance: web\/tests\/browser\/task\.spec\.ts › a › b$/);
  for (const part of [/at 1 commit\./, /Until 2026-12-29 00:00 UTC/, /another test covers the same rule, and the pull request names that one/, /1{40}, phone, in "Browser: test:browser"/, /load was 30, and up to 9/]) assert.match(one.body, part);
  assert.equal(one["labels[]"], "chance");
  assert.equal(one.body.match(/^~~~~~~~~$/gm).length, 4, "no test ends the block of its log");
  put([evil], 1);
  assert.deepEqual([issues.length, one.comments.length], [1, 0], "the same failure again changes nothing");
  assert.deepEqual(overdue(readIssues(gh), at(47)), []);
  one.body = one.body.replace("A check failed", "Somebody wrote here.\r\nA check failed");
  put([failure({ commit: "2".repeat(40) })], 24);
  assert.deepEqual([issues.length, one.comments.length], [1, 1]);
  assert.match(one.body, /^Somebody wrote here\.\nA check failed[^]*at 2 commits\.[^]*Until 2026-12-29 00:00/);
  assert.deepEqual(overdue(readIssues(gh), at(49)), [`#1 ${TASK} › a › b, since 2026-12-29, failed at 2 commits`]);
  one.state = "closed";
  assert.deepEqual([overdue(readIssues(gh), at(49)), openOnes(readIssues(gh))], [[], []]);
  put([failure({ commit: "3".repeat(40) })], 72);
  assert.deepEqual([issues.length, one.state], [1, "open"]);
  assert.match(one.body, /at 3 commits\.[^]*Until 2027-01-01/, "after its repair it has two days again");
  put([failure({ name: "z".repeat(300) })], 72);
  assert.equal(issues.length, 2);
  assert(issues[1].title.length <= 256);
});

test("an open issue of an earlier commit stops the next failure, and one that nobody can read stops all", () => {
  const { issues, gh } = hub();
  putDown(gh, [], [failure()], at(0));
  assert.deepEqual(openOnes(readIssues(gh)), [{ key: `${TASK} › a › b`, number: 1 }]);
  assert.equal(openBefore(readIssues(gh), failure()), undefined);
  assert.equal(openBefore(readIssues(gh), failure({ commit: "2".repeat(40) })).number, 1);
  issues[0].body = "Somebody took the end away";
  assert.throws(() => readIssues(gh), /#1 has the label/);
  issues[0].state = "closed";
  assert.deepEqual(readIssues(gh), []);
});
