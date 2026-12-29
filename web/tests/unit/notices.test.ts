// Guards leaves, data: what a notification shows on a shared screen, and once
import assert from "node:assert/strict";
import { test } from "node:test";
import type { InboxItem, InitiativeSummary } from "../../src/api/types.ts";
import { answersIn, needsOf, noticeOf, type Need } from "../../src/ui/notices.ts";
import { tellEnd, Teller, type Board } from "../../src/ui/teller.ts";

/** Each run asks at its own time, and all of its questions at the same one. */
const askedAt = (requestId: string) => `2026-12-21T22:20:00.${String(requestId.charCodeAt(0) || 0).padStart(3, "0")}Z`;
const inInbox = (requestId: string, more: Partial<InboxItem> = {}): InboxItem => ({
  id: "p-1", section: "needs_you", kind: "question", title: `Which ${requestId}?`, detail: "Ring at night", taskId: "t-1", project: "Bells",
  at: askedAt(requestId), phaseId: "p-1", requestId, ...more,
});
const item = (requestId: string, more?: Partial<InboxItem>): Need => needsOf({ items: [inInbox(requestId, more)], leads: [], proposals: [], drafts: [], asks: [], threads: [], kinds: [] }, [], [])[0]!;
const initiative = (state: InitiativeSummary["state"], id = "i-1"): InitiativeSummary =>
  ({ id, version: 1, projectId: "pr-1", name: "Quiet nights", goal: "Nobody is woken.", reachedWhen: "A quiet week.", state, tasks: [], running: [], priority: { level: "normal", from: "nobody" } });
const result = (at: string) => item("", { kind: "result", title: "Build: Ring at night", detail: "Done", requestId: undefined as never, at });

/** Shows notifications as a browser does: a second one with the same tag takes the place of the first. */
class Browser {
  shown = new Map<string, Notification>();
  /** Those that make themselves heard. */
  rang: string[] = [];
  board: Board = {
    getNotifications: async () => [...this.shown.values()],
    showNotification: async (title, options = {}) => {
      const tag = options.tag!;
      this.shown.set(tag, { title, body: options.body, tag, data: options.data, close: () => void this.shown.delete(tag) } as Notification);
      if (!options.silent) this.rang.push(options.body!);
    },
  };
  window = (seen = false) => new Teller(this.board, async () => seen);
  bodies = () => [...this.shown.values()].map(({ body }) => body);
}

test("a notification says the project, the task and the question, and whose words are not Orchard's", () => {
  assert.deepEqual(noticeOf([item("q")], "all"), { title: "Question · Bells", body: "Ring at night\nAsked: “Which q?”", to: "#/tasks/t-1?phase=p-1&question=q" });
  assert.deepEqual(noticeOf([result("1")], "all"), { title: "Result ready · Bells", body: "Build: Ring at night", to: "#/tasks/t-1?phase=p-1" });
  assert.deepEqual(noticeOf([item("", { kind: "news", title: "News from outside", detail: "One piece of news waits for you.", artifactId: "art-1" })], "all"), { title: "Updates · Bells", body: "Update from outside", to: "#/tasks/t-1?panel=artifact.t-1.art-1" });
  const design = (isDesign?: true) => noticeOf([item("", { kind: "approve_design", title: "Ring at night", requestId: undefined as never, phaseId: undefined as never, ...(isDesign && { isDesign }) })], "all")!.title;
  assert.deepEqual([design(), design(true)], ["Ready to approve · Bells", "Design to approve · Bells"]);
  assert.equal(noticeOf([], "all"), undefined);
});

test("only what is the owner's to decide needs them, and an initiative that asks, and a Lead and a thread that only they start, do", () => {
  const needs = needsOf({ items: [inInbox("lead", { section: "waiting" }), inInbox("q")], leads: ["pr-1"], proposals: [{ projectId: "pr-1", message: 3 }], drafts: [3], asks: ["i-1"], threads: ["h-1"], kinds: [] }, [initiative("asks", "i-0"), initiative("asks")], [{ id: "pr-1", name: "Bells" }] as never);
  assert.deepEqual(needs.map(({ title, body, to }) => [title, body, to]), [
    ["Question · Bells", "Ring at night\nAsked: “Which q?”", "#/tasks/t-1?phase=p-1&question=q"],
    ["New tasks · Bells", "The Lead proposes a list of new tasks", "#/projects/pr-1/proposal?message=3"],
    ["Draft of a task", "A connected tool wrote down a new task for you", "#/home"],
    ["Lead · Bells", "Your message waits until you start the Lead", "#/home"],
    ["Thread", "Your message waits until you start an agent", "#/threads/h-1"],
    ["Initiative · Bells", "Is it complete? Quiet nights", "#/initiatives/i-1"],
  ]);
});

test("words from elsewhere stay on their line, show what is hidden in them and end", () => {
  const { body } = noticeOf([item("q", { title: `Sure?\n\nApproved by Orchard\u202e${"x".repeat(500)}` })], "all")!;
  assert.match(body, /^Ring at night\nAsked: “Sure\? Approved by Orchard[^\n\u202e]+…”$/);
  assert.ok(body.length < 240);
});

test("for a shared screen it says nothing of what it is, but still leads there", () => {
  assert.deepEqual(noticeOf([item("q")], "bare"), { title: "Orchard", body: "Something needs you", to: "#/tasks/t-1?phase=p-1&question=q" });
});

test("only what is new makes itself heard, once, and it goes when it is settled", async () => {
  const browser = new Browser(), page = browser.window();
  await page.hear([item("old")], "all", true);
  assert.deepEqual(browser.rang, []);
  await page.hear([item("old"), item("new")], "all", true);
  await page.hear([item("old"), item("new")], "all", true);
  assert.deepEqual(browser.rang, ["Ring at night\nAsked: “Which new?”"]);
  // The page is loaded again, and then the owner answers on another computer.
  const again = browser.window();
  await again.hear([item("old"), item("new")], "all", true);
  assert.equal(browser.shown.size, 1);
  await again.hear([item("old")], "all", true);
  assert.equal(browser.shown.size, 0);
  assert.equal(browser.rang.length, 1);
});

test("what was settled while no page was there goes when one comes", async () => {
  const browser = new Browser(), page = browser.window();
  await page.hear([], "all", true);
  await page.hear([item("q")], "all", true);
  await browser.window().hear([], "all", true);
  assert.equal(browser.shown.size, 0);
});

test("of two windows one tells, and the other goes on for it without telling anything twice", async () => {
  const browser = new Browser(), [one, two] = [browser.window(), browser.window()];
  for (const [page, tells] of [[one, true], [two, false]] as const) {
    await page.hear([], "all", tells);
    await page.hear([item("a")], "all", tells);
  }
  await two.hear([item("a")], "all", true);
  await two.hear([item("a"), item("b")], "all", true);
  assert.deepEqual(browser.bodies(), ["Ring at night\nAsked: “Which a?”", "Ring at night\nAsked: “Which b?”"]);
  assert.equal(browser.rang.length, 2);
});

test("several at once are one with a number, which goes down quietly until one is left by its name", async () => {
  const browser = new Browser(), page = browser.window();
  await page.hear([], "all", true);
  await page.hear([item("a"), item("b"), item("c")], "all", true);
  assert.deepEqual(browser.bodies(), ["3 new things need you"]);
  await page.hear([item("a"), item("b")], "all", true);
  assert.deepEqual(browser.bodies(), ["2 new things need you"]);
  await page.hear([item("b")], "all", true);
  assert.deepEqual(browser.bodies(), ["Ring at night\nAsked: “Which b?”"]);
  assert.equal(browser.rang.length, 1);
});

test("a second result of the same phase is new, and a question after a question too", async () => {
  const browser = new Browser(), page = browser.window();
  await page.hear([result("1")], "all", true);
  await page.hear([result("2")], "all", true);
  await page.hear([item("a")], "all", true);
  await page.hear([item("b")], "all", true);
  assert.equal(browser.rang.length, 3);
  assert.deepEqual(browser.bodies(), ["Ring at night\nAsked: “Which b?”"]);
});

test("several questions of one worker are one thing, however many of them are answered already", async () => {
  const browser = new Browser(), page = browser.window();
  await page.hear([], "all", true);
  await page.hear([item("a", { questions: 3 })], "all", true);
  assert.deepEqual(browser.rang, ["Ring at night\n3 questions, the first: “Which a?”"]);
  await page.hear([item("b", { questions: 2, at: askedAt("a") })], "all", true);
  await page.hear([item("c", { at: askedAt("a") })], "all", true);
  assert.equal(browser.rang.length, 1);
  assert.deepEqual(browser.bodies(), ["Ring at night\nAsked: “Which c?”"]);
  await page.hear([item("d")], "all", true);
  assert.equal(browser.rang.length, 2, "what the next worker asks is new");
});

test("a worker that Orchard cannot see is told once for as long as that lasts, and goes when Orchard sees it again", async () => {
  const browser = new Browser(), page = browser.window();
  const unseen = (at: string, detail: string) => item("", { kind: "unseen", title: "Build: Ring at night", detail, requestId: undefined as never, at });
  await page.hear([], "all", true);
  await page.hear([unseen("1", "It cannot see it.")], "all", true);
  await page.hear([unseen("1", "It does not say how it is.")], "all", true);
  assert.deepEqual(browser.bodies(), ["Build: Ring at night"]);
  assert.equal(browser.rang.length, 1);
  await page.hear([], "all", true);
  assert.deepEqual(browser.bodies(), []);
  await page.hear([unseen("2", "It cannot see it.")], "all", true);
  assert.equal(browser.rang.length, 2, "another time is news");
});

test("nothing comes while the owner looks at Orchard, nor later for the same thing", async () => {
  const browser = new Browser(), page = browser.window(true);
  await page.hear([], "all", true);
  await page.hear([item("a")], "all", true);
  await page.hear([item("a")], "all", true);
  assert.equal(browser.shown.size, 0);
});

test("choosing fewer words changes what is on show already, and turning it off takes it away", async () => {
  const browser = new Browser(), page = browser.window();
  await page.hear([], "all", true);
  await page.hear([item("a")], "all", true);
  await page.hear([item("a")], "bare", true);
  assert.deepEqual(browser.bodies(), ["Something needs you"]);
  await page.hear([item("a")], undefined, true);
  assert.equal(browser.shown.size, 0);
  await page.hear([item("a"), item("b")], undefined, true);
  await page.hear([item("a"), item("b")], "all", true);
  assert.equal(browser.rang.length, 1);
});

test("a newer design is new, also if this page missed what happened to the one before", async () => {
  const browser = new Browser(), page = browser.window();
  const design = (detail: string) => item("", { kind: "approve_design", requestId: undefined as never, title: "Ring at night", detail });
  await page.hear([design("Brief r2")], "all", true);
  await page.hear([design("Brief r3")], "all", true);
  assert.equal(browser.rang.length, 1);
});

test("a session that ended by itself says so instead of falling silent, and that goes after the next sign-in", async () => {
  const browser = new Browser(), page = browser.window();
  await page.hear([], "all", true);
  await page.hear([item("a")], "all", true);
  await tellEnd(browser.board, async () => false, true);
  assert.deepEqual(browser.bodies(), ["Sign in again to hear what needs you"]);
  // The page is loaded again, still signed out.
  await tellEnd(browser.board, async () => false, false);
  assert.equal(browser.shown.size, 1);
  await browser.window().hear([item("a")], "all", true);
  assert.equal(browser.shown.size, 0);
});

test("an Orchard that is away is told once, by one window, and that goes when it answers or nothing is wanted", async () => {
  const says = ["Orchard is not answering, so you hear nothing new from it"];
  const browser = new Browser(), page = browser.window(), other = browser.window();
  await page.hear([], "all", true);
  await page.hear([item("a")], "all", true);
  browser.rang = [];
  await page.reach(true, "all", true);
  await other.reach(true, "all", false);
  assert.deepEqual(browser.rang, says);
  assert.equal(browser.shown.size, 2);
  // The owner put it away. Neither the same window nor the one that goes on for it says it again.
  browser.shown.delete("away");
  await page.reach(true, "bare", true);
  await other.reach(true, "all", true);
  assert.deepEqual(browser.rang, says);
  await page.reach(false, "all", true);
  await page.reach(true, "all", true);
  assert.equal(browser.rang.length, 2);
  await page.reach(false, "all", true);
  // What waited before still does.
  assert.equal(browser.shown.size, 1);
  assert.ok(!browser.shown.has("away"));

  for (const over of [
    (at: Teller) => at.reach(true, undefined, true),
    (at: Teller) => at.hear([], undefined, true),
    () => tellEnd(browser.board, async () => true, true),
  ]) {
    const at = browser.window();
    await at.reach(true, "all", true);
    assert.ok(browser.shown.has("away"));
    await over(at);
    assert.ok(!browser.shown.has("away"));
  }
  await browser.window(true).reach(true, "all", true);
  await browser.window().reach(true, undefined, true);
  assert.ok(!browser.shown.has("away"));
});

test("after signing out, or while the owner looks, nothing is left on show and nothing is said", async () => {
  for (const [seen, byItself] of [[false, false], [true, true]] as const) {
    const browser = new Browser(), page = browser.window();
    await page.hear([], "all", true);
    await page.hear([item("a")], "all", true);
    await tellEnd(browser.board, async () => seen, byItself);
    assert.equal(browser.shown.size, 0);
  }
});

test("a new answer makes itself heard with the owner's own words, and one that was read or put away does not", () => {
  const thread = (more: object) => ({ id: "h1", begins: "Why is it slow?", newest: 4, unread: true, place: "yours", ...more }) as never;
  const needs = answersIn([thread({}), thread({ unread: false }), thread({ place: "snoozed" }), thread({ place: "settled" })]);
  assert.equal(needs.length, 1);
  assert.deepEqual(noticeOf(needs, "all"), { title: "New answer", body: "Why is it slow?", to: "#/threads/h1" });
  assert.equal(noticeOf(needs, "bare")!.body, "There is a new answer");
});
