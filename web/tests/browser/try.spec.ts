// Guards tap, leaves, data: a tap at a tried page decides nothing about its result, and a lost answer is still one tap
import type { Page } from "@playwright/test";
import type { Preview } from "../../src/api/types.ts";
import { DECIDED } from "../../mock/previews.ts";
import { audit, dock, expect, test, type Orchard, madeAfter } from "./orchard.ts";

const card = (page: Page) => page.getByRole("region", { name: "Result of Build" });
const part = (page: Page) => card(page).getByRole("region", { name: "Try it yourself" });
const go = (page: Page) => part(page).getByRole("button", { name: /^Try it/ });
const link = (page: Page) => part(page).getByRole("link", { name: "Open the page in a new tab" });
const heading = (page: Page) => part(page).getByRole("heading");
const stop = (page: Page) => part(page).getByRole("button", { name: "Stop trying it" });
const project = (orchard: Orchard) => orchard.mock.project("prj-orchard");

/** One that runs already, by default a result of another project. */
function runs({ mock }: Orchard, more: Partial<Preview> = {}) {
  mock.previews.one = {
    id: "other", projectId: "prj-tide", project: "Tide", taskId: "t-tide", title: "Show the tide", phaseId: "t-tide-build", resultId: "res-tide", commit: "c".repeat(40),
    howToTry: { command: ["npm", "start"], opens: "/" }, state: "open", address: "http://try-other.localhost:21801/", ...more,
  };
}

test("the owner opens the page of a result, and stops it", async ({ page, orchard, context }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-late");
  const how = structuredClone(project(orchard).howToTry!);
  const { result } = mock.phase("t-late-build")[0];
  await expect(part(page)).toContainText("This runs code that an agent wrote, on this computer, and gives you a link. It is no check.");
  await expect(part(page)).toContainText(`With sh -c '${how.command[2]}'`);
  await expect(part(page)).not.toContainText(result!.commit.slice(0, 7));
  await audit(page);
  await go(page).click();
  await expect(part(page)).toContainText("It is not open yet.");
  await expect(heading(page)).toBeFocused();
  await expect(go(page)).toHaveCount(0);
  await expect(link(page)).toHaveCount(0);
  const path = "/api/phases/t-late-build/preview";
  expect(orchard.sent()).toMatchObject([{ path, body: { resultId: result!.id, commit: result!.commit, howToTry: how } }]);
  expect(orchard.sent()[0]!.body).not.toHaveProperty("newest");
  const id = orchard.sent()[0]!.body.requestId;

  mock.previewIs("open");
  await expect(link(page)).toHaveAttribute("href", "http://try-1.localhost:21800/needs#code=orchard-demo");
  await expect(part(page)).toContainText(how.note!);
  await expect(part(page)).toContainText("first forward port 21800 to it through ssh, with the same number on both sides. Close the tabs of earlier tries");
  await audit(page);
  await context.route("http://try-1.localhost:21800/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>None</title><script>if (opener) document.title = 'opener'</script>" }));
  const opened = context.waitForEvent("page");
  await link(page).click();
  const its = await opened;
  await expect(its).toHaveTitle("None");
  expect(await its.evaluate(() => document.referrer)).toBe("");
  await its.close();

  // The Host is not sure any more. The link goes, with whatever focus it had, and comes back.
  await link(page).focus();
  mock.previewIs("starting");
  await expect(link(page)).toHaveCount(0);
  await expect(heading(page)).toBeFocused();
  await expect(stop(page)).toBeVisible();
  mock.previewIs("open");
  await expect(link(page)).toBeVisible();

  const pendingChange = mock.holdChange();
  await stop(page).click();
  await pendingChange.asked;
  // Before anybody answers, the owner is done with it.
  await expect(link(page)).toHaveCount(0, { timeout: 1000 });
  pendingChange.release();
  await expect(part(page)).toContainText("It is being stopped.");
  await expect(stop(page)).toHaveCount(0);
  await expect(go(page)).toHaveCount(0);
  await expect(heading(page)).toBeFocused();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/previews/stop", body: { previewId: id } });
  await audit(page);
  mock.previewIs("ended", { why: "You stopped it.", output: "Ready." });
  await expect(part(page)).toContainText("It ended. You stopped it.");
  await expect(part(page).getByText("Ready.")).toBeVisible();
  await go(page).click();
  await expect(part(page)).toContainText("It is not open yet.");
  expect(orchard.sent().at(-1)).toMatchObject({ path, body: { newest: id } });
});

test("what the program prints stands there while it is open, and follows its end until the owner reads further up", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-late");
  await go(page).click();
  await expect(stop(page)).toBeVisible();
  const printed = part(page).locator("pre").last();
  mock.previewIs("starting", { output: "Building\u202E\n<b>not markup</b>" });
  await expect(printed).toHaveText("Building[U+202E]\n<b>not markup</b>");
  await expect(printed).toBeVisible();
  // Nothing of it is a link, only what the Host itself says is.
  mock.previewIs("open", { output: "Local: http://localhost:5173/" });
  await expect(printed).toHaveText("Local: http://localhost:5173/");
  await expect(printed.getByRole("link")).toHaveCount(0);
  await expect(link(page)).toHaveCount(1);
  await audit(page);

  const lines = (n: number) => Array.from({ length: n }, (_, i) => `GET /${i}`).join("\n");
  const left = () => printed.evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));
  mock.previewIs("open", { output: lines(80) });
  await expect(printed).toContainText("GET /79");
  await expect.poll(left).toBeLessThanOrEqual(1);
  mock.previewIs("open", { output: lines(120) });
  await expect(printed).toContainText("GET /119");
  await expect.poll(left).toBeLessThanOrEqual(1);
  await printed.evaluate((el) => new Promise((done) => { el.addEventListener("scroll", done, { once: true }); el.scrollTop = 40; }));
  mock.previewIs("open", { output: lines(160) });
  await expect(printed).toContainText("GET /159");
  expect(await printed.evaluate((el) => el.scrollTop)).toBe(40);

  // What the owner closed stays closed.
  await part(page).getByText("Output", { exact: true }).click();
  await expect(printed).toBeHidden();
  mock.previewIs("open", { output: lines(161) });
  await expect(printed).toContainText("GET /160");
  await expect(printed).toBeHidden();

  // The next one begins with nothing.
  mock.previewIs("ended");
  await go(page).click();
  await expect(part(page)).toContainText("It is not open yet.");
  await expect(part(page).getByText("Output", { exact: true })).toHaveCount(0);
});

test("why a try ended, and why none begins, stand there word for word", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-late");
  mock.previews.cannot = "This result does not wait for you any more.";
  await go(page).click();
  await expect(part(page).getByRole("alert")).toContainText("This result does not wait for you any more.");
  mock.previews.cannot = undefined;
  await go(page).click();
  await expect(stop(page)).toBeVisible();
  const why = "Orchard could not be sure that the page is from this result: something else listens on its port. That is another program, or a server that its command put into the background. The command has to stay in the foreground.";
  mock.previewIs("ended", { why, output: "Local: http://localhost:5173/\n<b>not markup</b>" });
  await expect(part(page)).toContainText(`It ended. ${why}`);
  await expect(part(page)).toContainText("<b>not markup</b>");
  await expect(go(page)).toHaveText("Try it again");
  await audit(page);

  // The command changes while the owner reads.
  project(orchard).howToTry = { command: ["npm", "start"], opens: "/" };
  mock.changed([], ["prj-orchard"]);
  await expect(part(page).getByText("Changed while you were here: the command that serves the page")).toBeVisible();
  await expect(go(page)).toHaveAttribute("aria-disabled", "true");
  await part(page).getByRole("button", { name: "I read what changed" }).click();
  await go(page).click();
  await expect.poll(() => orchard.sent().at(-1)!.body.howToTry).toEqual({ command: ["npm", "start"], opens: "/" });
});

test("a decided or replaced result has no link any more, and only one that waits can be tried", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-late?phase=t-late-build");
  await go(page).click();
  await expect(stop(page)).toBeVisible();
  mock.previewIs("open");
  await expect(link(page)).toBeVisible();
  const [phase, task] = mock.phase("t-late-build");
  phase.result = { ...phase.result!, id: "res-newer", summary: "A newer one." };
  mock.changed([task.id], []);
  await expect(part(page)).toContainText("This is about an earlier result of this phase. It is being stopped.");
  await expect(link(page)).toHaveCount(0);
  await expect(go(page)).toHaveCount(0);
  mock.previewIs("ended", { why: DECIDED, output: "Printed by the earlier one" });
  await expect(part(page)).toContainText(`This is about an earlier result of this phase. It ended. ${DECIDED}`);
  await expect(part(page).getByText("Output", { exact: true }), "what the earlier one printed says nothing about this one").toHaveCount(0);
  await expect(part(page)).not.toContainText("Printed by the earlier one");
  await expect(go(page)).toHaveText("Try it");
  await part(page).getByRole("button", { name: "I read what changed" }).click();
  await go(page).click();
  await expect(stop(page)).toBeVisible();
  mock.previewIs("open");
  await expect(link(page)).toBeVisible();

  phase.checks = phase.checks.map((c) => ({ ...c, state: "pass" }));
  mock.changed([task.id], []);
  await dock(page).getByRole("button", { name: "I read what changed" }).click();
  await madeAfter(dock(page).getByRole("button", { name: "Accept", exact: true }), "Build");
  await expect(card(page)).toContainText("Accepted by");
  await expect(link(page)).toHaveCount(0);
  await expect(part(page)).toContainText("It is being stopped.");
  mock.previewIs("ended", { why: DECIDED });
  await expect(part(page)).toHaveCount(0);
});

test("one that runs already is named and can be stopped here, also of another project", async ({ page, orchard }) => {
  const { mock } = orchard;
  runs(orchard);
  await orchard.open("tasks/t-late");
  await expect(part(page)).toContainText("Only one result can be open at a time, and now it is one of Show the tide in Tide.");
  await expect(part(page).getByRole("link", { name: "Show the tide" })).toHaveAttribute("href", "#/tasks/t-tide?phase=t-tide-build");
  await expect(link(page)).toHaveCount(0);
  await expect(go(page)).toHaveCount(0);
  await audit(page);
  await part(page).getByRole("button", { name: "Stop the other one" }).click();
  await expect(part(page)).toContainText("Orchard is stopping a result of Show the tide in Tide.");
  await expect(heading(page)).toBeFocused();
  expect(orchard.sent()).toMatchObject([{ path: "/api/previews/stop", body: { previewId: "other" } }]);
  mock.previewIs("ended");
  await expect(go(page)).toHaveAttribute("aria-disabled", "false");
  // How the other one ended is no matter of this result.
  await expect(part(page)).not.toContainText("It ended.");

  // Another window was faster, and this one hears of it by the refusal.
  runs(orchard, { id: "faster", state: "starting" });
  await go(page).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText('A result of "Show the tide" in Tide is open already. Stop that one first.');
  expect(orchard.sent().at(-1)!.body).toMatchObject({ newest: "other" });
  await expect(part(page).getByRole("button", { name: "Stop the other one" })).toBeVisible();
});

test("a page that loads again finds the one that runs, and without Orchard there is no link", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-late");
  mock.loseAnswers = true;
  await go(page).click();
  await expect.poll(() => mock.previews.one?.state).toBe("starting");
  mock.loseAnswers = false;
  await expect(stop(page)).toBeVisible({ timeout: 15_000 });
  mock.previewIs("open");
  await expect(link(page)).toBeVisible();
  await page.reload();
  await expect(link(page)).toBeVisible();
  const ids = new Set(orchard.sent().map(({ body }) => body.requestId));
  expect(ids.size, "one tap").toBe(1);
  mock.stop();
  await expect(link(page)).toHaveCount(0);
  await expect(stop(page)).toHaveAttribute("aria-disabled", "true");
  await expect(part(page)).toContainText("Nobody knows how it stands until Orchard answers again.");
  mock.up = true;
  await expect(link(page)).toBeVisible({ timeout: 15_000 });
});

test("what a worker proposes is taken over with one tap", async ({ page, orchard }) => {
  const { mock } = orchard;
  const howToTry = { command: ["node", "serve.js"], opens: "/needs", note: "<b>Sample</b>" };
  delete project(orchard).howToTry;
  project(orchard).proposedToTry = { howToTry, taskId: "t-late", title: "Refuse late saves from a stopped worker" };
  await orchard.open("tasks/t-late");
  await expect(card(page)).toContainText("A worker proposes how you can open this project’s page. You can agree in the settings of the project.");
  await expect(part(page), "and nothing runs before the owner agreed").toHaveCount(0);
  await audit(page);
  await card(page).getByRole("link", { name: "the settings of the project" }).click();
  await expect(page.getByRole("main")).toContainText("A worker proposes how. Nothing runs before you agree.");
  await page.getByRole("button", { name: "Change how a result is tried" }).click();
  const proposed = page.getByRole("region", { name: "A worker proposes this" });
  await expect(proposed).toContainText("node serve.js");
  await expect(proposed).toContainText("<b>Sample</b>");
  await audit(page);

  // Another worker proposes something else while the owner reads.
  const other = { ...howToTry, command: ["node", "other.js"] };
  project(orchard).proposedToTry = { howToTry: other, taskId: "t-late", title: "Refuse late saves from a stopped worker" };
  mock.changed([], ["prj-orchard"]);
  await expect(proposed).toContainText("Changed while you were here: what the worker proposes");
  await proposed.getByRole("button", { name: "I read what changed" }).click();
  await proposed.getByRole("button", { name: "Use this" }).click();
  await expect(proposed).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Trying a result" })).toBeFocused();
  await expect(page.getByLabel("Command that serves the page")).toHaveValue("node other.js");
  expect(orchard.sent()).toMatchObject([{ path: "/api/projects/prj-orchard/how-to-try", body: { howToTry: other } }]);
  await page.goBack();
  await expect(go(page)).toBeVisible();
});

test("a project that does not say how leads to its settings, and an open question is no reason against it", async ({ page, orchard }) => {
  const { mock } = orchard;
  const had = structuredClone(project(orchard).howToTry!);
  delete project(orchard).howToTry;
  await orchard.open("tasks/t-late");
  await expect(card(page)).toContainText("To open the page of this project as a result changes it, name the program that serves it in the settings of the project.");
  await expect(part(page)).toHaveCount(0);
  await audit(page);
  await card(page).getByRole("link", { name: "the settings of the project" }).click();
  await expect(page.getByRole("heading", { name: "Trying a result" })).toBeVisible();
  await page.goBack();
  project(orchard).howToTry = had;
  mock.phase("t-late-build")[0].status = "asks";
  mock.changed(["t-late"], ["prj-orchard"]);
  await go(page).click();
  await expect(stop(page)).toBeVisible();
});

test("a tap on Stop never decides about the result, however late it comes", async ({ page, orchard }) => {
  const { mock } = orchard;
  // Before the page opens. What changes on it has to be read before anything can be accepted.
  mock.phase("t-late-build")[0].checks.forEach((check) => { check.state = "pass"; });
  await orchard.open("tasks/t-late");
  await go(page).click();
  await expect(stop(page)).toBeVisible();
  mock.previewIs("open");
  await expect(link(page)).toBeVisible();
  // Also while a picture that one of these taps opened covers the page.
  const accept = dock(page).getByRole("button", { name: "Accept", exact: true, includeHidden: true });
  await expect(accept).toHaveAttribute("aria-disabled", "false");
  await stop(page).scrollIntoViewIfNeeded();
  const at = (await stop(page).boundingBox())!;
  const before = (await accept.boundingBox())!;
  // Less than two pixels, because the page above it does not end on a whole one.
  const stays = async () => {
    const now = (await accept.boundingBox())!;
    expect(Math.hypot(now.x - before.x, now.y - before.y)).toBeLessThan(2);
  };
  // The Host is not sure, so the link and its line go while the owner's finger is on its way.
  mock.previewIs("starting");
  await expect(part(page)).toContainText("There is no link right now.");
  await stays();
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.click(at.x + 10, at.y + 4);
  // What stands there by now may open, such as the changes. That decides nothing.
  await page.goto(`${orchard.url}#/tasks/t-late`);
  mock.previewIs("stopping");
  await expect(part(page)).toContainText("It is being stopped.");
  await stays();
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await page.waitForTimeout(100);
  // On a phone the Lead can open there, and takes the place of the page.
  await page.goto(`${orchard.url}#/tasks/t-late`);
  await expect(accept).toBeVisible();
  await stays();
  expect(orchard.sent().filter((sent) => sent.path.endsWith("/result"))).toEqual([]);
});

test("a new result has to be read before it is tried, also one that came during a try", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-late-build");
  const arrives = (id: string, commit: string) => {
    phase.result = { ...phase.result!, id, commit };
    mock.changed(["t-late"], []);
  };
  await orchard.open("tasks/t-late");
  const news = part(page).getByRole("group", { name: "What changed, for: Try it" });
  await expect(go(page)).toHaveAttribute("aria-disabled", "false");
  arrives("res-2", "2".repeat(40));
  await expect(news).toContainText("the result, from commit a41f09c to 2222222");
  await expect(dock(page).getByRole("group", { name: /^What changed, for: Accept/ })).toBeVisible();
  await go(page).click({ force: true });
  await page.waitForTimeout(60);
  expect(orchard.sent()).toEqual([]);
  await audit(page);
  await news.getByRole("button", { name: "I read what changed" }).click();
  await go(page).click();
  await expect(stop(page)).toBeVisible();
  expect(orchard.sent()).toMatchObject([{ body: { resultId: "res-2", commit: "2".repeat(40) } }]);

  arrives("res-3", "3".repeat(40));
  mock.previewIs("ended", { why: DECIDED });
  await expect(news).toContainText("the result, from commit 2222222 to 3333333");
  await expect(go(page)).toHaveAttribute("aria-disabled", "true");
});

test("the page takes the link away before the Host has noticed that nobody waits for the result", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.previews.late = true;
  await orchard.open("tasks/t-late?phase=t-late-build");
  const [phase] = mock.phase("t-late-build");
  await go(page).click();
  await expect(stop(page)).toBeVisible();
  mock.previewIs("open");
  await expect(link(page)).toBeVisible();
  const first = phase.result!;
  phase.result = { ...first, id: "res-newer" };
  mock.changed(["t-late"], []);
  await expect(link(page)).toHaveCount(0);
  await expect(part(page)).toContainText("This is about an earlier result of this phase. It is being stopped.");
  phase.result = first;
  mock.changed(["t-late"], []);
  await expect(link(page)).toBeVisible();
  phase.result = { ...first, decision: { kind: "sent_back", by: "Drew", at: "2026-12-21T09:00:00Z" } };
  mock.changed(["t-late"], []);
  await expect(link(page)).toHaveCount(0);
  expect(mock.previews.one?.state, "the Host still says so").toBe("open");
});

test("what goes by itself hands the focus on", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-late?phase=t-late-build");
  await go(page).focus();
  runs(orchard, { projectId: "prj-orchard", project: "Orchard", taskId: "t-late", phaseId: mock.task("t-late").phaseDetails.at(-1)!.id, title: "Refuse late saves from a stopped worker" });
  mock.previews.late = true;
  mock.changed([], ["prj-orchard"]);
  // Another phase of this task is named by its own name.
  await expect(part(page)).toContainText(`now it is one of ${mock.task("t-late").phaseDetails.at(-1)!.name} in this task.`);
  await expect(heading(page)).toBeFocused();
  const [phase] = mock.phase("t-late-build");
  phase.result!.decision = { kind: "sent_back", by: "Drew", at: "2026-12-21T09:00:00Z" };
  mock.changed(["t-late"], []);
  await expect(part(page)).toHaveCount(0);
  await expect(card(page).getByRole("heading", { name: "Result of Build" })).toBeFocused();
});

const toTest = (page: Page) => card(page).getByRole("button", { name: "Test it in a folder of your own", exact: true });
const copies = (page: Page) => card(page).getByRole("button", { name: "Copy the command" });

test("the owner copies how to get exactly this commit, and how to remove it again", async ({ page, orchard, context }) => {
  const { mock } = orchard;
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const pasted = () => page.evaluate(() => navigator.clipboard.readText());
  await orchard.open("tasks/t-late");
  const [phase] = mock.phase("t-late-build");
  const seen = phase.result!.commit;
  await expect(copies(page)).toHaveCount(0);
  await toTest(page).click();
  await expect(card(page)).toContainText("An agent wrote this. Whatever you run in that folder, also git, can reach everything that you can.");
  await audit(page);
  await copies(page).click();
  await expect(card(page).getByRole("status").filter({ hasText: "Copied." })).toBeVisible();
  const command = await pasted();
  expect(command.split(seen)).toHaveLength(3);
  await expect(card(page).getByText(command, { exact: true })).toBeVisible();
  await card(page).getByRole("button", { name: "Copy how to remove it" }).click();
  await expect.poll(pasted).toContain(`worktree remove`);

  // A newer result takes its place. What was copied is not about that one.
  phase.result = { ...phase.result!, id: "res-newer", commit: "d".repeat(40) };
  phase.save!.commit = phase.result.commit;
  mock.changed();
  await expect(card(page)).toContainText("This puts commit ddddddd into");
  await expect(card(page).getByText("Copied.")).toHaveCount(0);
  await copies(page).click();
  await expect.poll(async () => (await pasted()).split("d".repeat(40)).length).toBe(3);
  expect(orchard.sent()).toEqual([]);

  // Once it is decided it goes, and with it nobody loses their place.
  await copies(page).focus();
  phase.result = { ...phase.result, decision: { kind: "sent_back", by: "Drew", at: new Date().toISOString() } };
  phase.status = "continue";
  mock.changed();
  await expect(toTest(page)).toHaveCount(0);
  await expect(page.locator("#made-t-late-build")).toBeFocused();
});

test("without a clipboard the command is marked, ready to be copied by hand", async ({ page, orchard }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await orchard.open("tasks/t-late");
  await toTest(page).click();
  await copies(page).click();
  await expect(card(page)).toContainText("The browser did not allow it. The text is marked, so you can copy it yourself.");
  const { commit } = orchard.mock.phase("t-late-build")[0].result!;
  const marked = await page.evaluate(() => getSelection()!.toString().trim());
  expect(marked).toMatch(/^git -C \S+ fetch /);
  expect(marked.endsWith(`-try-${commit.slice(0, 7)} ${commit}`)).toBe(true);
});
