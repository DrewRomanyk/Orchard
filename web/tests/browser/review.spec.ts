import type { Page } from "@playwright/test";
import { audit, expect, test, type Orchard } from "./orchard.ts";

const LINK = "https://github.com/tide/timer/pull/12";
const address = (link = LINK) => `projects/prj-orchard/review?link=${encodeURIComponent(link)}`;
const place = ({ mock }: Orchard) => { mock.project("prj-orchard").upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" }; };
const card = (page: Page) => page.getByRole("region", { name: "Pull request" });
const start = (page: Page) => page.getByRole("button", { name: /^Start the review of #12/ });

/** An account that works outside of the sandbox. */
function outside({ mock }: Orchard) {
  mock.world.accounts.push({
    id: "plugin-t3-code", name: "Codex through t3-code", kind: "codex", available: true, budget: "no_limit", starts: "ask", pays: "The plugin says: your plan.", reach: "Everything that you can reach.", plugin: "t3-code", signedIn: "confirmed-0",
  });
}

test("the owner looks at a pull request from somebody else's copy, and one tap reviews exactly that", async ({ page, orchard }) => {
  place(orchard);
  outside(orchard);
  await orchard.open("projects/prj-orchard");
  await page.getByRole("link", { name: "Review a pull request" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Review a pull request");
  await expect(start(page)).toHaveCount(0);
  await page.getByLabel("Link to the pull request").fill(LINK);
  await page.getByRole("button", { name: "Look at it" }).click();
  await expect(page.getByRole("heading", { name: "Pull request #12" })).toBeFocused();
  await expect(page).toHaveURL(/review\?link=https/);
  const part = card(page);
  await expect(part).toContainText("Somebody else’s copy, sam/timer");
  await expect(part).toContainText("AGENTS.md changed tells agents what to do");
  await expect(part).toContainText("ring.sh new, can be run");
  await part.getByText("What the reviewer is told").click();
  await expect(part).toContainText("The owner knows what is wrong with pull request #12, and what the review could not check.");
  await audit(page);

  // None of their code runs unless the owner says so, and an agent that nothing holds back never reads it.
  const checks = part.getByLabel("Run the project’s checks on it");
  await expect(checks).not.toBeChecked();
  await expect(part.getByRole("radio", { name: /^Codex through t3-code/ })).toBeDisabled();
  await part.getByRole("radio", { name: /^Codex Who pays/ }).check();
  await checks.check();
  await start(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Review #12 from somebody else's copy");
  const task = page.getByRole("region", { name: "What is reviewed" });
  await expect(task).toContainText("Somebody else’s copy, sam/timer");
  await expect(task).toContainText("on the author’s code");
  // Nothing of a review goes to a branch, so none is named.
  await expect(page.getByRole("heading", { name: "Branch", exact: true })).toHaveCount(0);
  await audit(page);

  const [sent, ...more] = orchard.sent();
  expect(more).toEqual([]);
  const { review } = orchard.mock.world.tasks.at(-1)!;
  expect(sent).toMatchObject({ path: "/api/projects/prj-orchard/reviews", body: { look: expect.any(String), id: { scope: "tide/timer", name: "12" }, version: review!.version, accountId: "acc-codex", checks: review!.checks } });
  expect(review!.checks.length).toBeGreaterThan(0);
});

test("a newer commit takes the start and the word about its code away until the owner read it", async ({ page, orchard }) => {
  place(orchard);
  await orchard.open(address());
  const part = card(page);
  await part.getByRole("radio", { name: /^Codex Who pays/ }).check();
  await part.getByLabel("Run the project’s checks on it").check();
  // The same again is another look, and nothing that the owner has to read.
  await page.getByRole("button", { name: "Look again" }).click();
  await expect(part.getByLabel("Run the project’s checks on it")).toBeChecked();
  orchard.mock.incoming = { version: "f".repeat(40), title: "Ring twice" };
  await page.getByRole("button", { name: "Look again" }).click();
  await expect(part).toContainText("to fffffff and its title");
  await expect(part.getByLabel("Run the project’s checks on it")).not.toBeChecked();
  await expect(start(page)).toHaveAttribute("aria-disabled", "true");
  await part.getByRole("button", { name: "I read what changed" }).click();
  await start(page).click();
  await expect(page.getByRole("region", { name: "What is reviewed" })).toContainText("None runs the author’s code");
  expect(orchard.sent().map(({ body }) => [body.version, body.checks])).toEqual([["f".repeat(40), []]]);
});

test("a tap whose answer was lost is sent again as it was, and makes one review", async ({ page, orchard }) => {
  place(orchard);
  const { mock } = orchard;
  await orchard.open(address());
  await card(page).getByRole("radio", { name: /^Codex Who pays/ }).check();
  mock.loseAnswers = true;
  await start(page).click();
  await expect(page.getByText("It is not known whether this review was created.")).toBeVisible();
  mock.loseAnswers = false;
  const { version } = mock.world.tasks.at(-1)!.review!;
  // Whatever GitHub says now, the owner may still not know whether there is a review.
  const again = page.getByRole("button", { name: "Look again" });
  mock.incoming = { version: "f".repeat(40) };
  await again.click();
  await expect(card(page)).toContainText("fffffff, compared with");
  await expect(card(page)).toContainText(`It is about commit ${version.slice(0, 7)} only.`);
  mock.incoming = "GitHub did not answer.";
  await again.click();
  await expect(card(page).getByRole("alert").filter({ hasText: "GitHub did not answer." })).toBeVisible();
  await expect(page.getByText("It is not known whether this review was created.")).toBeVisible();
  await expect(start(page)).toHaveText("Start the review of #12 with Codex");
  await start(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Review #12 from somebody else's copy");
  expect(mock.world.tasks.filter((task) => task.review)).toHaveLength(1);
});

test("the button names what it starts, and is off while the field holds another link or GitHub is asked again", async ({ page, orchard }) => {
  place(orchard);
  orchard.mock.incoming = { files: [{ path: "ring.sh\nREADME.md", was: "added", holds: "program", steers: false }], steering: 0 };
  await orchard.open(address());
  const part = card(page);
  await expect(part.getByText("ring.sh␊README.md")).toBeVisible();
  await part.getByRole("radio", { name: /^Codex Who pays/ }).check();
  await expect(start(page)).toHaveText("Start the review of #12 with Codex");
  await expect(start(page)).toHaveAttribute("aria-disabled", "false");
  const field = page.getByLabel("Link to the pull request");
  await field.fill(LINK.replace("12", "13"));
  await expect(start(page)).toHaveAttribute("aria-disabled", "true");
  await expect(part).toContainText("The field above holds another link.");
  await field.fill("");
  await expect(start(page)).toHaveAttribute("aria-disabled", "false");
  await field.fill(LINK);

  const looks = await hold(page);
  const again = page.getByRole("button", { name: "Look again" });
  await again.click();
  await expect(asking(page)).toBeVisible();
  await expect(again).toHaveAttribute("aria-disabled", "true");
  await expect(start(page)).toHaveAttribute("aria-disabled", "true");
  looks.answer();
  await expect(again).toHaveAttribute("aria-disabled", "false");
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
const asking = (page: Page) => card(page).getByRole("status").filter({ hasText: "Asking GitHub again." });

test("a look that was cut off says that no answer came, and from when the old one is", async ({ page, orchard }) => {
  place(orchard);
  await orchard.open(address());
  const part = card(page);
  await part.getByRole("radio", { name: /^Codex Who pays/ }).check();
  await expect(start(page)).toHaveAttribute("aria-disabled", "false");
  const looks = await hold(page);
  await page.getByRole("button", { name: "Look again" }).click();
  await expect(asking(page)).toBeVisible();
  orchard.mock.dropStreams();
  await expect(part.getByRole("status").filter({ hasText: "No new answer came from GitHub. This is from" })).toBeVisible();
  await expect(asking(page)).toHaveCount(0);
  await expect(start(page)).toHaveAttribute("aria-disabled", "false");
  expect(looks.count).toBe(1);
  looks.answer();
  await page.getByRole("button", { name: "Look again" }).click();
  await expect(part.getByText("No new answer came")).toHaveCount(0);
});

test("coming back to a pull request says that GitHub is asked again, once", async ({ page, orchard }) => {
  place(orchard);
  await orchard.open(address());
  await expect(card(page)).toContainText("Somebody else’s copy, sam/timer");
  const looks = await hold(page);
  for (let times = 0; times < 2; times++) {
    await page.getByRole("link", { name: "Orchard", exact: true }).last().click();
    await expect(page).toHaveURL(/projects\/prj-orchard$/);
    await page.goBack();
    await expect(asking(page)).toBeVisible();
  }
  await expect(card(page)).toContainText("Somebody else’s copy, sam/timer");
  await expect(card(page)).toContainText("Off until GitHub has answered.");
  looks.answer();
  await expect(asking(page)).toHaveCount(0);
  expect(looks.count).toBe(1);
});

test("what waits for a review waits until it is accepted, because nobody merges it", async ({ page, orchard }) => {
  place(orchard);
  const { mock } = orchard;
  await orchard.open(address());
  await card(page).getByRole("radio", { name: /^Codex Who pays/ }).check();
  await start(page).click();
  await expect(page.getByRole("region", { name: "What is reviewed" })).toBeVisible();
  await page.goto(`${orchard.url}#/tasks/t-logs`);
  await page.getByText("Let it wait for another task").click();
  await page.getByRole("button", { name: "Choose a task to wait for" }).click();
  await page.getByRole("combobox", { name: "Task to wait for" }).fill("Review #12");
  await page.keyboard.press("Enter");
  const until = page.getByLabel("Until");
  await expect(until.getByRole("option")).toHaveText(["Its design is approved", "It is accepted"]);
  await expect(until).toHaveValue("accepted");
  await page.getByRole("button", { name: "Save what it waits for" }).click();
  await expect(page.getByRole("region", { name: "What it waits for" })).toContainText("is accepted.");
  expect(mock.task("t-logs").plan.waits.map((wait) => wait.until)).toEqual(["accepted"]);
});

test("the owner's own branch runs the checks at once, and what cannot be read says why", async ({ page, orchard }) => {
  place(orchard);
  outside(orchard);
  const { mock } = orchard;
  mock.incoming = "There is no pull request #12 at tide/timer.";
  await orchard.open(address());
  await expect(card(page)).toContainText("There is no pull request #12 at tide/timer.");
  await expect(start(page)).toHaveCount(0);
  mock.incoming = { whose: "place", copy: undefined as never, steering: 0, files: [] };
  await page.getByRole("button", { name: "Look again" }).click();
  await expect(card(page)).toContainText("A branch in the repository itself");
  await expect(card(page).getByLabel("Run the project’s checks on it")).toBeChecked();
  await expect(card(page).getByRole("radio", { name: /^Codex through t3-code/ })).toBeEnabled();
  await audit(page);
  // Without a place there, no pull request is one of this project.
  delete mock.project("prj-orchard").upstream;
  mock.changed([], ["prj-orchard"]);
  await expect(page.getByText("First name the repository on GitHub in")).toBeVisible();
});

test("a review of somebody else's copy offers nothing that the Host refuses for it", async ({ page, orchard }) => {
  place(orchard);
  outside(orchard);
  const { mock } = orchard;
  await orchard.open(address());
  await card(page).getByRole("radio", { name: /^Codex Who pays/ }).check();
  await start(page).click();
  await expect(page.getByRole("region", { name: "What is reviewed" })).toBeVisible();
  const task = mock.world.tasks.at(-1)!;
  const phase = task.phaseDetails[0]!;

  // Its question can be the author's words, so no Lead gets it, although this project has one.
  expect(mock.project("prj-orchard").lead).toBeDefined();
  const like = structuredClone(mock.world.tasks.flatMap(({ requests }) => requests).find(({ state, leadNote, original }) => state === "open" && !leadNote && !original)!);
  task.requests = [{ ...like, id: "q-theirs", phaseId: phase.id, publication: 1, revision: 1, with: "owner" }];
  phase.status = "asks";
  mock.changed([task.id], [task.projectId]);
  await expect(page.getByRole("button", { name: /^Answer and continue/ })).toBeVisible();
  await expect(page.getByText("Or ask the project’s Lead")).toHaveCount(0);

  task.requests = [];
  Object.assign(phase.run!, { endedAt: "2026-12-24T10:00:00Z", ending: "stopped" });
  phase.status = "stopped";
  mock.changed([task.id], [task.projectId]);
  await page.getByRole("region", { name: /^Continue/ }).getByRole("button", { name: "Change", exact: true }).click();
  await expect(page.getByRole("radio", { name: /^Codex through t3-code An agent through a plugin works outside/ })).toBeDisabled();

  mock.project("prj-orchard").howToTry = { command: ["vite"], opens: "/" };
  mock.finish(phase, task);
  mock.changed([task.id], [task.projectId]);
  await expect(page.getByText("It rings, and once too late.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Try it yourself" })).toHaveCount(0);

  // One zero byte is enough for git. The owner has to know that something is there that they do not see.
  mock.world.changes.set(phase.save!.commit, [{ path: "ring.txt", added: 0, removed: 0, becomes: "program" }, { path: "sounds.txt", added: 90_000, removed: 0 }]);
  await page.goto(`${orchard.url}#/tasks/${task.id}?show=changes`);
  const files = page.getByRole("tabpanel", { name: "Changes" });
  await expect(files).toContainText("ring.txtbinary, can be run nowGit takes this file for binary, so its content is not shown here. The reviewer’s git does show it.");
  await expect(files).toContainText("sounds.txt90000 added, 0 removedToo large to show here.");
});

test("what a review found stands in the order of its weight, each at its place, and decides nothing unread", async ({ page, orchard }) => {
  place(orchard);
  const { mock } = orchard;
  await orchard.open(address());
  await card(page).getByRole("radio", { name: /^Codex Who pays/ }).check();
  await start(page).click();
  await expect(page.getByRole("region", { name: "What is reviewed" })).toBeVisible();
  const task = mock.world.tasks.at(-1)!;
  const phase = task.phaseDetails[0]!;
  mock.finish(phase, task);
  mock.changed([task.id], [task.projectId]);
  const result = page.getByRole("article", { name: "Result of Review" });
  const found = result.getByRole("group", { name: "What the review found" });
  const all = found.getByRole("list");
  await expect(all).toHaveCount(3);
  for (const [at, name, count] of [[0, "Blocks: it must not be taken like this", 1], [1, "Matters: it should be repaired", 2], [2, "Small: it can stay", 1]] as const) {
    await expect(all.nth(at)).toHaveAccessibleName(name);
    await expect(all.nth(at).getByRole("listitem")).toHaveCount(count);
  }
  await expect(all.first()).toContainText("ring.sh, line 4The timer rings a minute late");
  await expect(all.first()).toContainText("How it knows: Line 4 adds up what it slept");
  await expect(result).toContainText("The review names nothing that it could not check.");
  await expect(result).not.toContainText("The worker names no gaps.");
  await audit(page);

  // Another list is another result to the owner, also when nothing else changed. Its words are only words.
  const accept = result.getByRole("button", { name: /^Accept commit/ });
  await expect(accept).toHaveAttribute("aria-disabled", "false");
  phase.result!.findings = [{ weight: "small", place: { file: `a\n${"long/".repeat(60)}<b>b</b>` }, text: "<img src=x> [here](https://example.com)", evidence: "Read it." }];
  mock.changed([task.id], [task.projectId]);
  await expect(accept).toHaveAttribute("aria-disabled", "true");
  await expect(result).toContainText("the words of the result");
  await expect(found).toContainText("a␊long/");
  await expect(found).toContainText("<b>b</b>");
  await expect(found.locator("img, a, b")).toHaveCount(0);
  phase.result!.gaps = ["Not the sounds."];
  mock.changed([task.id], [task.projectId]);
  await expect(result.getByRole("group", { name: "What the review could not check" })).toContainText("Not the sounds.");
  await audit(page);
});

/** An accepted review, with its task open. */
async function accepted(page: Page, orchard: Orchard) {
  place(orchard);
  const { mock } = orchard;
  await orchard.open(address());
  await card(page).getByRole("radio", { name: /^Codex Who pays/ }).check();
  await start(page).click();
  await expect(page.getByRole("region", { name: "What is reviewed" })).toBeVisible();
  const task = mock.world.tasks.at(-1)!;
  mock.finish(task.phaseDetails[0]!, task);
  mock.changed([task.id], [task.projectId]);
  const tell = page.getByRole("region", { name: "Tell the author" });
  const accept = page.getByRole("button", { name: /^Accept commit/ });
  await expect(accept).toBeVisible();
  await expect(tell).toHaveCount(0);
  await accept.click();
  await expect(tell).toContainText("Orchard sends nothing to GitHub.");
  return { task, tell };
}

test("from a stranger's copy the owner adds each part of the text, changes it and copies it", async ({ page, orchard, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { task, tell } = await accepted(page, orchard);
  const before = orchard.sent().length;
  // It looks like a place of Orchard, and is only the reviewer's.
  task.phaseDetails.at(-1)!.result!.summary = "**a`** [`b`](x)`";
  await tell.getByRole("button", { name: "Prepare the text…" }).click();
  await expect(page).toHaveURL(/text=1/);
  await expect(tell).toContainText("A model wrote this after reading what sam wrote.");
  const field = tell.getByLabel("Text for the pull request");
  const short = task.review!.version.slice(0, 7);
  const last = "A model wrote this review with Orchard. I read it before I sent it.";
  await expect(field).toHaveValue(new RegExp(`^\\*\\*Review of commit ${short}\\.\\*\\* [^\\n]+\\n\\n${last}$`));
  await audit(page);
  await expect(tell.getByRole("group", { name: "Part 1 of 5" })).toContainText("(x)");
  // What they add says the words that they read. Only the address of the place is new, and that one is Orchard's.
  const second = tell.getByRole("group", { name: "Part 2 of 5" });
  await expect(second).toContainText("Blocks ring.sh, line 4");
  await expect(tell.getByRole("list", { name: "Parts of the review" })).not.toContainText("https://");
  const read = (await second.innerText()).replace("Part 2 of 5", "");
  const empty = await field.inputValue();
  await tell.getByRole("button", { name: "Add part 2" }).click();
  const added = (await field.inputValue()).replace(empty.slice(0, -last.length), "").replace(last, "");
  const words = (text: string) => text.replace(/\]\(https:[^)]+\)/, "").replace(/[*`[\]]/g, "").split(/\s+/).filter(Boolean);
  expect(words(added)).toEqual(words(read));
  await expect(tell.getByRole("button", { name: "Part 2 is in the text" })).toHaveAttribute("aria-disabled", "true");
  await expect(field).toHaveValue(new RegExp(`ring\\.sh#L4\\)\\n\\nThe timer rings[^]+${last}$`));

  // What nobody can see does not go out by accident.
  const copy = tell.getByRole("button", { name: "Copy the text" });
  await field.fill("Good\u200b work.");
  await expect(tell).toContainText("It has signs that one cannot see.");
  await expect(copy).toHaveAttribute("aria-disabled", "true");
  await tell.getByRole("button", { name: "Take them out" }).click();
  await copy.click();
  await expect(tell.getByRole("status")).toHaveText("Copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Good work.");
  // An empty field stays empty, and what they wrote is there after they looked elsewhere.
  await field.fill("");
  await expect(field).toHaveValue("");
  await field.fill("Mine.");
  await tell.getByRole("button", { name: "Not now" }).click();
  await tell.getByRole("button", { name: "Prepare the text…" }).click();
  await expect(field).toHaveValue("Mine.");
  expect(orchard.sent()).toHaveLength(before);
});

test("from a branch in the project's own place all parts are in the text", async ({ page, orchard }) => {
  orchard.mock.incoming = { whose: "place" };
  const { tell } = await accepted(page, orchard);
  await tell.getByRole("button", { name: "Prepare the text…" }).click();
  await expect(tell.getByRole("list", { name: "Parts of the review" })).toHaveCount(0);
  const field = tell.getByLabel("Text for the pull request");
  for (const says of [/It rings, and once too late\./, /The timer rings/, /The name says nothing/]) await expect(field).toHaveValue(says);
  await audit(page);
});
