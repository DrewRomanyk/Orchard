// Guards tap, rights, data: the start of a review is for the commit that was shown, and there is one
import type { Page } from "@playwright/test";
import { audit, beside, choices, chosen, dock, expect, more, type Orchard, pick, picker, test } from "./orchard.ts";
import { CANNOT } from "../../mock/fates.ts";

// While Orchard's service worker takes the page over, a request can go past `page.route`, and then nothing holds it back.
test.use({ serviceWorkers: "block" });

const LINK = "https://github.com/tide/timer/pull/12";
const address = (link = LINK) => `projects/prj-orchard/review?link=${encodeURIComponent(link)}`;
const place = ({ mock }: Orchard) => { mock.project("prj-orchard").upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" }; };
const card = (page: Page) => page.getByRole("region", { name: /^Pull request/ });
const start = (page: Page) => page.getByRole("button", { name: /^Review #12/ });

/** An account of a plugin, from before Orchard started agents only by itself. */
function ofPlugin({ mock }: Orchard) {
  mock.world.accounts.push({
    id: "plugin-t3-code", name: "Codex through t3-code", kind: "codex", cannot: CANNOT, available: false, why: "Nothing starts on this account any more.", budget: "no_limit", starts: "ask", billed: "unknown", pays: "", reach: "", plugin: "t3-code",
  });
}

test("pasting a project link looks it up automatically, selects an eligible reviewer, and reviews exactly that", async ({ page, orchard }) => {
  place(orchard);
  ofPlugin(orchard);
  await orchard.open("projects/prj-orchard");
  await pick(page, "Review a pull request");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Review a pull request");
  await expect(page.getByRole("button", { name: "Look at it" })).toHaveCount(0);
  await expect(start(page)).toHaveCount(0);
  await page.getByLabel("Pull request link").fill(LINK);
  await expect(page.getByRole("heading", { name: "Pull request #12" })).toBeVisible();
  await expect(page).toHaveURL(/review\?link=https/);
  const part = card(page);
  await expect(part).toContainText("fork (sam/timer)");
  await expect(part).toContainText("AGENTS.mdchangedinstructs agents");
  await expect(part).toContainText("scripts/schedule.shnew, executable");
  await part.getByText("Details").click();
  await part.getByText("Review brief").click();
  await expect(part).toContainText("The owner knows what is wrong with pull request #12, and what the review could not check.");
  await audit(page);

  // None of their code runs unless the owner says so, and an eligible reviewer is pre-selected.
  const checks = part.getByLabel("Run checks on sam’s code");
  await expect(checks).not.toBeChecked();
  await expect(chosen(part)).toHaveAccessibleName("Reviewer: Codex chooses the model");
  await expect((await picker(part)).getByRole("button", { name: "Claude Code chooses the model" })).toBeVisible();
  await expect(page.getByRole("button", { name: /through t3-code/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await checks.check();
  await start(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Review #12 from somebody else's copy");
  const task = page.getByRole("region", { name: "Pull request #12" });
  await expect(task).toContainText("fork (sam/timer)");
  await expect(task.getByRole("link", { name: "Review latest" })).toHaveAttribute("href", /review\?link=https/);
  // Nothing of a review goes to a branch, so none is named.
  await expect(page.getByRole("heading", { name: "Branch", exact: true })).toHaveCount(0);
  await audit(page);

  const [sent, ...more] = orchard.sent();
  expect(more).toEqual([]);
  const { review } = orchard.mock.world.tasks.at(-1)!;
  expect(sent).toMatchObject({ path: "/api/projects/prj-orchard/reviews", body: { look: expect.any(String), id: { scope: "tide/timer", name: "12" }, version: review!.version, accountId: "acc-codex", checks: review!.checks } });
  expect(review!.checks.length).toBeGreaterThan(0);
});

test("only a whole link of this repository is looked up without a tap, once, and the owner goes on typing", async ({ page, orchard }) => {
  place(orchard);
  const looks: string[] = [];
  page.on("request", (request) => { const { pathname, searchParams } = new URL(request.url()); if (pathname.endsWith("/pull-request") && searchParams.has("link")) looks.push(searchParams.get("link")!); });
  await orchard.open("projects/prj-orchard/review");
  const field = page.getByLabel("Pull request link");
  for (const no of ["https://github.com/other/repo/pull/12", "https://github.com.evil.example/tide/timer/pull/12", `${LINK}/files`, "https://github.com/tide/timer/pull/"]) {
    await field.fill(no);
    await page.waitForTimeout(450);
  }
  expect(looks).toEqual([]);
  await field.fill("");
  await field.pressSequentially(LINK, { delay: 20 });
  await expect(page.getByRole("heading", { name: "Pull request #12" })).toBeVisible();
  expect(looks).toEqual([LINK]);
  await expect(field).toBeFocused();
  await page.keyboard.type("3");
  await expect(field).toHaveValue(`${LINK}3`);
  expect(orchard.sent()).toEqual([]);
});

test("the reviewer that the button names never becomes another one by itself", async ({ page, orchard }) => {
  place(orchard);
  const { mock } = orchard;
  await orchard.open(address());
  await expect(start(page)).toHaveText("Review #12 with Codex");
  Object.assign(mock.world.accounts.find(({ name }) => name === "Codex")!, { available: false, why: "Codex is not signed in." });
  mock.changed();
  await expect(start(page)).toHaveAttribute("aria-disabled", "true");
  await expect(start(page)).toHaveText("Review #12 with Codex");
  expect(orchard.sent()).toEqual([]);
});

test("the owner can pick a tracked pull request for this repository without pasting a link", async ({ page, orchard }) => {
  place(orchard);
  orchard.mock.artifacts.fill();
  const pull = orchard.mock.artifacts.get("art-pull");
  pull.link = LINK;
  pull.place = "github.com/tide/timer";
  await orchard.open("projects/prj-orchard/review");
  await page.getByRole("button", { name: /Show who pays before every start/ }).click();
  await expect(page.getByRole("heading", { name: "Pull request #12" })).toBeVisible();
  await expect(start(page)).toHaveText("Review #12 with Codex");
  const name = page.getByRole("link", { name: "Pull request #12", exact: true });
  await expect(name).toHaveAttribute("href", /panel=artifact\.t-pays\.art-pull/);
  const here = page.url();
  await name.press("Enter");
  await expect(page).toHaveURL(/panel=artifact\.t-pays\.art-pull/);
  await expect(page.getByRole("region", { name: "Artifact overview" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(here);
  await expect(start(page)).toHaveText("Review #12 with Codex");
  expect(orchard.sent().filter(({ path }) => !path.endsWith("/seen"))).toEqual([]);
  await audit(page);
});

test("a newer commit takes the start and the word about its code away until the owner read it", async ({ page, orchard }) => {
  place(orchard);
  await orchard.open(address());
  const part = card(page);
  await part.getByLabel("Run checks on sam’s code").check();
  // The same again is another look, and nothing that the owner has to read.
  await part.getByRole("button", { name: "Refresh" }).click();
  await expect(part.getByLabel("Run checks on sam’s code")).toBeChecked();
  orchard.mock.incoming = { version: "f".repeat(40), title: "Recalculate wakeup after suspend" };
  await part.getByRole("button", { name: "Refresh" }).click();
  await expect(part).toContainText("to fffffff and its title");
  await expect(part.getByLabel("Run checks on sam’s code")).not.toBeChecked();
  await expect(start(page)).toHaveAttribute("aria-disabled", "true");
  await part.getByRole("button", { name: "I read what changed" }).click();
  await start(page).click();
  const taskCard = page.getByRole("region", { name: "Pull request #12" });
  await taskCard.getByText("Details").click();
  await expect(taskCard).toContainText("ChecksNone");
  expect(orchard.sent().map(({ body }) => [body.version, body.checks])).toEqual([["f".repeat(40), []]]);
});

for (const lookup of ["same commit", "new commit", "no answer", "another link"]) test(`returning to the same pull request after a lost reply retries the original review with ${lookup}`, async ({ page, orchard }) => {
  place(orchard);
  const { mock } = orchard;
  await orchard.open(address());
  mock.loseAnswers = true;
  await start(page).click();
  await expect(page.getByText("It is not known whether this review was created.")).toBeVisible();
  // The transport retries a dropped connection before the page asks the owner.
  const attempts = orchard.sent();
  const first = attempts[0]!;
  expect(first.body.requestId).toEqual(expect.any(String));
  for (const attempt of attempts) expect(attempt).toEqual(first);
  mock.loseAnswers = false;
  await expect(start(page)).toHaveAttribute("aria-disabled", "false");
  await page.getByRole("link", { name: "Orchard", exact: true }).last().click();
  await expect(page).toHaveURL(/projects\/prj-orchard$/);
  const { version } = mock.world.tasks.at(-1)!.review!;
  if (lookup === "new commit") mock.incoming = { version: "f".repeat(40) };
  if (lookup === "no answer") mock.incoming = "GitHub did not answer.";
  if (lookup === "another link") {
    // Even if the mock refuses the link to a tab, the original tap belongs to this pull request.
    await page.goto(`${orchard.url}#/${address("https://github.com/Tide/Timer/pull/012/files")}`);
  } else await page.goBack();
  await expect(card(page)).toContainText(lookup === "another link" ? "This is no link to a pull request."
    : lookup === "same commit" ? "This commit already has a review"
    : lookup === "new commit" ? `Earlier commit ${version.slice(0, 7)} was reviewed` : "GitHub did not answer.");
  const read = card(page).getByRole("button", { name: "I read what changed" });
  if (await read.isVisible()) await read.click();
  expect(orchard.sent()).toEqual(attempts);
  await expect(start(page)).toHaveAttribute("aria-disabled", "false");
  await start(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Review #12 from somebody else's copy");
  const reviews = mock.world.tasks.filter((task) => task.review);
  expect(reviews.map((task) => task.review!.version)).toHaveLength(1);
  expect(reviews[0]!.phaseDetails[0]!.run!.generation).toBe(1);
  expect(orchard.sent()).toEqual([...attempts, first]);
});

test("a slow review start explains why the owner is waiting", async ({ page, orchard }) => {
  place(orchard);
  const { mock } = orchard;
  mock.world.accounts[0]!.kept = { at: "2026-12-23T10:17:00Z", why: "Codex could not list its models." };
  await orchard.open(address());
  mock.slow = 800;
  await start(page).click();
  await expect(card(page).getByText("Asking Codex first. This can take half a minute.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Review #12 from somebody else's copy");
});

test("a refused review and an unanswered review both keep project checks off when the owner chose that", async ({ page, orchard }) => {
  place(orchard);
  const { mock } = orchard;
  mock.incoming = { whose: "place", copy: undefined as never };
  await orchard.open(address());
  const checks = card(page).getByLabel("Run project checks on this pull request");
  await expect(checks).toBeChecked();
  await checks.uncheck();
  await page.route("**/projects/prj-orchard/reviews", (route) => route.fulfill({
    status: 409, json: { error: "outdated", message: "This look expired." },
  }), { times: 1 });
  const refresh = page.waitForResponse((response) => response.url().includes("/pull-request?link="));
  await start(page).click();
  await refresh;
  await expect(checks).not.toBeChecked();
  mock.loseAnswers = true;
  await start(page).click();
  await expect(page.getByText("It is not known whether this review was created.")).toBeVisible();
  mock.loseAnswers = false;
  await expect(start(page)).toHaveAttribute("aria-disabled", "false");
  await page.getByRole("link", { name: "Orchard", exact: true }).last().click();
  await expect(page).toHaveURL(/projects\/prj-orchard$/);
  await page.goBack();
  await expect(card(page)).toContainText("This commit already has a review");
  await card(page).getByRole("button", { name: "Change it and add another one" }).click();
  await expect(checks).not.toBeChecked();
  const read = card(page).getByRole("button", { name: "I read what changed" });
  if (await read.isVisible()) await read.click();
  await start(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Review #12:/);
  expect(mock.world.tasks.filter((task) => task.review).map((task) => task.review!.checks)).toEqual([[], []]);
});

test("an unanswered review stays with its pull request until the owner chooses another start", async ({ page, orchard }) => {
  place(orchard);
  const { mock } = orchard;
  await orchard.open(address());
  await card(page).getByRole("checkbox").check();
  mock.loseAnswers = true;
  await start(page).click();
  const unsure = page.getByText("It is not known whether this review was created.");
  await expect(unsure).toBeVisible();
  const attempts = orchard.sent();
  const first = attempts[0]!;
  expect(first.body.requestId).toEqual(expect.any(String));
  for (const attempt of attempts) expect(attempt).toEqual(first);
  mock.loseAnswers = false;
  await expect(start(page)).toHaveAttribute("aria-disabled", "false");
  await page.goto(`${orchard.url}#/${address(LINK.replace("/12", "/13"))}`);
  await expect(page.getByRole("button", { name: /^Review #13/ })).toBeVisible();
  await expect(unsure).toHaveCount(0);
  await expect(start(page)).toHaveCount(0);
  mock.incoming = { version: "f".repeat(40) };
  await page.goBack();
  await expect(card(page)).toContainText("was reviewed");
  await expect(unsure).toBeVisible();
  await expect(card(page)).toContainText("Repository checks");
  expect(orchard.sent()).toEqual(attempts);
  await card(page).getByRole("button", { name: "Change it and add another one" }).click();
  await expect(unsure).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: "Orchard did not answer" })).toHaveCount(0);
  const read = card(page).getByRole("button", { name: "I read what changed" });
  if (await read.isVisible()) await read.click();
  await expect(card(page).getByRole("checkbox")).not.toBeChecked();
  await start(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Review #12 from somebody else's copy");
  const second = orchard.sent().at(-1)!;
  expect(orchard.sent()).toEqual([...attempts, second]);
  expect(second.body.requestId).toEqual(expect.any(String));
  expect(second.body.requestId).not.toEqual(first.body.requestId);
  expect(second.body).toMatchObject({ version: "f".repeat(40), checks: [] });
  expect(mock.world.tasks.filter((task) => task.review)).toHaveLength(2);
});

test("a tap whose answer was lost is sent again as it was, and makes one review", async ({ page, orchard }) => {
  place(orchard);
  const { mock } = orchard;
  await orchard.open(address());
  mock.loseAnswers = true;
  await start(page).click();
  await expect(page.getByText("It is not known whether this review was created.")).toBeVisible();
  mock.loseAnswers = false;
  const { version } = mock.world.tasks.at(-1)!.review!;
  // Whatever GitHub says now, the owner may still not know whether there is a review.
  const again = card(page).getByRole("button", { name: "Refresh" });
  mock.incoming = { version: "f".repeat(40) };
  await again.click();
  await expect(card(page)).toContainText(`Commit ${version.slice(0, 7)}.`);
  mock.incoming = "GitHub did not answer.";
  await again.click();
  await expect(card(page).getByRole("alert").filter({ hasText: "GitHub did not answer." })).toBeVisible();
  await expect(page.getByText("It is not known whether this review was created.")).toBeVisible();
  await expect(start(page)).toHaveText("Review #12 with Codex");
  await start(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Review #12 from somebody else's copy");
  expect(mock.world.tasks.filter((task) => task.review)).toHaveLength(1);
});

test("the button names what it starts, and is off while another link is typed or GitHub is refreshing", async ({ page, orchard }) => {
  place(orchard);
  orchard.mock.incoming = { files: [{ path: "schedule.sh\nREADME.md", was: "added", holds: "program", steers: false }], steering: 0 };
  await orchard.open(address());
  const part = card(page);
  await expect(part.getByText("schedule.sh␊README.md")).toBeVisible();
  await expect(start(page)).toHaveText("Review #12 with Codex");
  await expect(start(page)).toHaveAttribute("aria-disabled", "false");
  const field = page.getByLabel("Pull request link");
  await field.fill("https://github.com/other/repo/pull/13");
  await expect(start(page)).toHaveAttribute("aria-disabled", "true");
  await expect(part).toContainText("Press Enter above to load the new link, or clear the field.");
  await field.fill("");
  await expect(start(page)).toHaveAttribute("aria-disabled", "false");
  await field.fill(LINK);

  const looks = await hold(page);
  const again = part.getByRole("button", { name: "Refresh" });
  await again.click();
  await expect(asking(page)).toBeVisible();
  await expect(again).toBeDisabled();
  await expect(start(page)).toHaveAttribute("aria-disabled", "true");
  looks.answer();
  await expect(again).toBeEnabled();
  await expect(start(page)).toHaveAttribute("aria-disabled", "false");
});

/** Holds back every look from now on, and counts them. */
async function hold(page: Page) {
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  const looks = { count: 0, answer: () => answer() };
  await page.route("**/pull-request?link=*", async (route) => { looks.count++; await held; await route.continue().catch(() => {}); });
  return looks;
}
const asking = (page: Page) => card(page).getByRole("status").filter({ hasText: "Refreshing from GitHub…" });

test("a look that was cut off says that GitHub could not be reached, and from when the old data is", async ({ page, orchard }) => {
  place(orchard);
  await orchard.open(address());
  const part = card(page);
  await expect(start(page)).toHaveAttribute("aria-disabled", "false");
  const looks = await hold(page);
  await part.getByRole("button", { name: "Refresh" }).click();
  await expect(asking(page)).toBeVisible();
  orchard.mock.dropStreams();
  await expect(part.getByRole("status").filter({ hasText: "Could not reach GitHub. Showing data from" })).toBeVisible();
  await expect(asking(page)).toHaveCount(0);
  await expect(start(page)).toHaveAttribute("aria-disabled", "false");
  expect(looks.count).toBe(1);
  looks.answer();
  await part.getByRole("button", { name: "Refresh" }).click();
  await expect(part.getByText("Could not reach GitHub")).toHaveCount(0);
});

test("coming back to a pull request says that GitHub is asked again, once", async ({ page, orchard }) => {
  place(orchard);
  await orchard.open(address());
  await expect(card(page)).toContainText("fork (sam/timer)");
  const looks = await hold(page);
  for (let times = 0; times < 2; times++) {
    await page.getByRole("link", { name: "Orchard", exact: true }).last().click();
    await expect(page).toHaveURL(/projects\/prj-orchard$/);
    await page.goBack();
    await expect(asking(page)).toBeVisible();
  }
  await expect(card(page)).toContainText("fork (sam/timer)");
  await expect(card(page)).toContainText("Waiting for GitHub…");
  looks.answer();
  await expect(asking(page)).toHaveCount(0);
  expect(looks.count).toBe(1);
});

test("what waits for a review waits until it is accepted, because nobody merges it", async ({ page, orchard }) => {
  place(orchard);
  const { mock } = orchard;
  await orchard.open(address());
  await start(page).click();
  await expect(page.getByRole("region", { name: "Pull request #12" })).toBeVisible();
  await page.goto(`${orchard.url}#/tasks/t-logs`);
  const menu = await choices(page, "Let it wait for another task…");
  await menu.getByRole("combobox", { name: "Task to wait for" }).fill("Review #12");
  await menu.getByRole("option", { name: /Review #12/ }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Waits for this" })).toContainText("is accepted.");
  expect(mock.task("t-logs").plan.waits.map((wait) => wait.until)).toEqual(["accepted"]);
  // What can be said more of it is no more than that.
  const until = (await more(page, "Change what it waits for…")).getByLabel("Until");
  await until.click();
  await expect(page.getByRole("menuitemradio")).toHaveText(["It is approved", "It is accepted"]);
});

test("the owner's own branch runs the checks at once, and what cannot be read says why", async ({ page, orchard }) => {
  place(orchard);
  ofPlugin(orchard);
  const { mock } = orchard;
  mock.incoming = "There is no pull request #12 at tide/timer.";
  await orchard.open(address());
  await expect(card(page)).toContainText("There is no pull request #12 at tide/timer.");
  await expect(start(page)).toHaveCount(0);
  mock.incoming = { whose: "place", copy: undefined as never, steering: 0, files: [] };
  await card(page).getByRole("button", { name: "Refresh" }).click();
  await expect(card(page)).toContainText("branch in this repository");
  await expect(card(page).getByLabel("Run project checks on this pull request")).toBeChecked();
  await expect((await picker(card(page))).getByRole("button", { name: "Claude Code chooses the model" })).toBeVisible();
  await expect(page.getByRole("button", { name: /through t3-code/ })).toHaveCount(0);
  await audit(page);
  // Without a place there, no pull request is one of this project.
  delete mock.project("prj-orchard").upstream;
  mock.changed([], ["prj-orchard"]);
  await expect(page.getByText("Set a GitHub repository in")).toBeVisible();
});

test("a review of somebody else's copy offers nothing that the Host refuses for it", async ({ page, orchard }) => {
  place(orchard);
  ofPlugin(orchard);
  const { mock } = orchard;
  await orchard.open(address());
  await start(page).click();
  await expect(page.getByRole("region", { name: "Pull request #12" })).toBeVisible();
  const task = mock.world.tasks.at(-1)!;
  const phase = task.phaseDetails[0]!;

  // Its question can be the author's words, so no Lead gets it, although this project has one.
  expect(mock.project("prj-orchard").lead).toBeDefined();
  const like = structuredClone(mock.world.tasks.flatMap(({ requests }) => requests).find(({ state, leadNote, original }) => state === "open" && !leadNote && !original)!);
  task.requests = [{ ...like, id: "q-theirs", phaseId: phase.id, publication: 1, revision: 1, with: "owner" }];
  phase.status = "asks";
  mock.changed([task.id], [task.projectId]);
  await expect(page.getByRole("button", { name: /^Answer and continue/ })).toBeVisible();
  await expect(page.getByText("Ask the Lead instead")).toHaveCount(0);

  task.requests = [];
  Object.assign(phase.run!, { endedAt: "2026-12-24T10:00:00Z", ending: "stopped" });
  phase.status = "stopped";
  mock.changed([task.id], [task.projectId]);
  const open = await picker(page.getByRole("region", { name: /^Continue/ }));
  await expect(open.getByRole("button", { name: "Claude Code chooses the model" })).toBeVisible();
  await expect(open.getByRole("button", { name: /through t3-code/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  mock.project("prj-orchard").howToTry = { command: ["vite"], opens: "/" };
  mock.finish(phase, task);
  mock.world.changes.set(phase.save!.commit, [{ path: "schedule.bin", added: 0, removed: 0, becomes: "program" }, { path: "sounds.txt", added: 90_000, removed: 0 }]);
  mock.changed([task.id], [task.projectId]);
  await expect(page.getByText("Wall-clock recovery works on macOS")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Try it yourself" })).toHaveCount(0);

  // One zero byte is enough for git. The owner has to know that something is there that they do not see.
  await page.goto(`${orchard.url}#/tasks/${task.id}?show=changes`);
  const files = beside(page, "Changes");
  await expect(files).toContainText("schedule.bin binary, can be run nowGit takes this file for binary, so its content is not shown here. The reviewer’s git does show it.");
  await expect(files).toContainText("sounds.txt 90000 added, 0 removedToo large to show here.");
});

test("review findings render as GitHub-style comments with code context, and decide nothing unread", async ({ page, orchard }) => {
  place(orchard);
  const { mock } = orchard;
  await orchard.open(address());
  await start(page).click();
  await expect(page.getByRole("region", { name: "Pull request #12" })).toBeVisible();
  const task = mock.world.tasks.at(-1)!;
  const phase = task.phaseDetails[0]!;
  mock.finish(phase, task);
  mock.changed([task.id], [task.projectId]);
  const result = page.getByRole("region", { name: "Result of Review" });
  const found = result.getByRole("region", { name: "Review findings" });
  const items = found.getByRole("listitem");
  await expect(items).toHaveCount(4);
  await expect(items.first()).toContainText("scripts/schedule.sh:4");
  await expect(items.first()).toContainText("Blocks");
  await expect(items.first().getByLabel("Code context")).toContainText('while [ "$elapsed" -lt "$deadline" ]; do');
  await expect(items.first()).toContainText("Evidence: Line 4 adds the sleep interval");
  await expect(result).not.toContainText("What the review could not check");
  await audit(page);

  // Another list is another result to the owner, also when nothing else changed. Its words are only words.
  const accept = dock(page).getByRole("button", { name: /^Accept/ });
  await expect(accept).toHaveAttribute("aria-disabled", "false");
  phase.result!.findings = [{ weight: "small", place: { file: `a\n${"long/".repeat(60)}<b>b</b>` }, text: "<img src=x> [here](https://example.com)", evidence: "Read it." }];
  mock.changed([task.id], [task.projectId]);
  await expect(accept).toHaveAttribute("aria-disabled", "true");
  await expect(dock(page)).toContainText("the words of the result");
  await expect(found).toContainText("a␊long/");
  await expect(found).toContainText("<b>b</b>");
  await expect(found.locator("img, a, b")).toHaveCount(0);
  phase.result!.gaps = ["Suspend behavior on Linux."];
  mock.changed([task.id], [task.projectId]);
  await expect(result.getByText("What the review could not check").locator("..")).toContainText("Suspend behavior on Linux.");
  await audit(page);
});

/** An accepted review, with its task open and reply composer immediately visible. */
async function accepted(page: Page, orchard: Orchard) {
  place(orchard);
  const { mock } = orchard;
  await orchard.open(address());
  await start(page).click();
  await expect(page.getByRole("region", { name: "Pull request #12" })).toBeVisible();
  const task = mock.world.tasks.at(-1)!;
  mock.finish(task.phaseDetails[0]!, task);
  mock.changed([task.id], [task.projectId]);
  const tell = page.getByRole("region", { name: "Send review comments" });
  const accept = dock(page).getByRole("button", { name: "Accept review" });
  await expect(accept).toBeVisible();
  await expect(tell).toHaveCount(0);
  await accept.click();
  await expect(tell).toBeVisible();
  // Nobody merges a review, so accepted is its end.
  await expect(page.getByRole("heading", { name: "Is it merged?" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open pull request" })).toHaveCount(0);
  return { task, tell };
}

test("from a fork nothing is preselected, the owner toggles comments with Include, edits and copies", async ({ page, orchard, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { task, tell } = await accepted(page, orchard);
  const before = orchard.sent().length;
  await expect(tell).toContainText("A model wrote these after reading what sam wrote. It comes from a fork, so nothing is chosen for you.");
  for (const box of await tell.getByRole("checkbox", { name: "Include" }).all()) await expect(box).not.toBeChecked();
  const field = tell.getByLabel("Comment for GitHub");
  const short = task.review!.version.slice(0, 7);
  const last = "A model wrote this review with Orchard. I read it before I sent it.";
  await expect(field).toHaveValue(new RegExp(`^\\*\\*Review of commit ${short}\\.\\*\\* [^\\n]+\\n\\n${last}$`));
  await audit(page);

  const items = tell.getByRole("list", { name: "Review comments" }).getByRole("listitem");
  await expect(items).toHaveCount(5);
  // One below the other, also where a long file name leaves little room.
  const edges = await items.getByRole("checkbox", { name: "Include" }).evaluateAll((all) => all.map((box) => Math.round(box.getBoundingClientRect().x)));
  expect(new Set(edges).size).toBe(1);
  const second = items.nth(1);
  await expect(second).toContainText("scripts/schedule.sh:4");
  await expect(second.getByLabel("Code context")).toContainText('while [ "$elapsed" -lt "$deadline" ]; do');
  const include = second.getByRole("checkbox", { name: "Include" });
  await expect(include).not.toBeChecked();
  // What they add says the words that they read. Only the place, which stands above the code, is a link in it.
  const read = (await second.locator("p").allInnerTexts()).join(" ").split(/\s+/).filter(Boolean);
  const empty = await field.inputValue();
  await include.check();
  await expect(include).toBeChecked();
  const added = (await field.inputValue()).replace(empty.slice(0, -last.length), "").replace(last, "").trim();
  expect(added.slice(added.indexOf("\n\n")).replace(/[*`]/g, "").split(/\s+/).filter(Boolean)).toEqual(read);
  await expect(field).toHaveValue(new RegExp(`scripts/schedule\\.sh#L4\\)\\n\\nThe schedule fires[^]+${last}$`));

  // Unchecking removes that part cleanly.
  await include.uncheck();
  await expect(field).toHaveValue(new RegExp(`^\\*\\*Review of commit ${short}\\.\\*\\* [^\\n]+\\n\\n${last}$`));

  // What nobody can see does not go out by accident.
  const copy = tell.getByRole("button", { name: "Copy review" });
  await field.fill("Good\u200b work.");
  await expect(tell).toContainText("Invisible characters found.");
  await expect(copy).toHaveAttribute("aria-disabled", "true");
  await tell.getByRole("button", { name: "Remove them" }).click();
  await copy.click();
  await expect(tell.getByRole("status")).toHaveText("Copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Good work.");
  // An empty field stays empty.
  await field.fill("");
  await expect(field).toHaveValue("");
  await field.fill("Mine.");
  await page.goto(`${orchard.url}#/projects`);
  await expect(field).toHaveCount(0);
  await page.goBack();
  await expect(field).toHaveValue("Mine.");
  expect(orchard.sent()).toHaveLength(before);
});

test("from a branch in the project's own place all comments are preselected and toggleable", async ({ page, orchard }) => {
  orchard.mock.incoming = { whose: "place" };
  const { tell } = await accepted(page, orchard);
  const checks = tell.getByRole("list", { name: "Review comments" }).getByRole("checkbox", { name: "Include" });
  await expect(checks).toHaveCount(5);
  await expect(checks.first()).toBeChecked();
  const field = tell.getByLabel("Comment for GitHub");
  for (const says of [/Wall-clock recovery works/, /The schedule fires/, /strict shell flags/]) await expect(field).toHaveValue(says);
  await checks.nth(1).uncheck();
  await expect(field).not.toHaveValue(/The schedule fires/);
  await audit(page);
});

test("Home separates a review finding’s location from its weight", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-late-build");
  Object.assign(phase.result!, { gaps: [], review: { word: "findings", generation: 1 }, findings: [
    { weight: "blocks", text: "A save gets lost.", evidence: "Stopped it twice.", place: { file: "crates/store/src/saves.rs", line: 42 } },
    { weight: "small", text: "A word is wrong.", evidence: "Read it." },
  ] });
  for (const check of phase.checks) Object.assign(check, { state: "pass", commit: phase.result!.commit });
  await orchard.open();
  const result = page.getByRole("table", { name: "Needs you" }).getByRole("row").filter({ hasText: "Refuse late saves" });
  await result.getByRole("button", { name: "Accept…", exact: true }).click();
  await expect(result.getByRole("paragraph")).toContainText(["saves.rs:42 Blocks", "General Small"]);
});
