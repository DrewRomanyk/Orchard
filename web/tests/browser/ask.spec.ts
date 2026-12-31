// Guards tap, data: a prompt starts one Lead, the one that it names, and once
import type { Page } from "@playwright/test";
import { asksFor, audit, expect, holdRequest, picker, pickProject, projectChoice, takes, test, type Orchard, SEND, usually } from "./orchard.ts";

// A new task is one prompt to the Lead of its project.

const PACK = "/api/projects/prj-pack/lead/messages";
const phone = () => test.info().project.name === "phone";
const wish = (page: Page) => page.getByLabel("What should be done?");
const send = (page: Page) => page.getByRole("button", { name: SEND });
const sentTo = (orchard: Orchard, path: string) => orchard.sent().filter((one) => one.path === path).map(({ body }) => body);
/** The Lead's conversation, beside the project or in its place. */
const talk = (page: Page) => (phone() ? page.locator("#main") : page.getByRole("complementary", { name: "The Lead" })).getByRole("log");

test("a new task that is asked for while the page still loads begins in the project of the page, unless one goes on", async ({ page, orchard }) => {
  let [come, late] = [() => {}, Promise.resolve()];
  const hold = () => { late = new Promise((done) => (come = done)); };
  await page.route("**/api/tasks", async (route) => { await late; await route.fallback(); });
  const early = async () => {
    await expect(page.locator("h1")).toHaveText("Say when a council is worth it");
    await expect(page.getByRole("navigation", { name: "Where you are" })).toHaveCount(phone() ? 0 : 1);
    await page.keyboard.press("Alt+KeyN");
  };
  hold();
  await orchard.open("tasks/t-council");
  await early();
  await expect(wish(page)).toHaveCount(0);
  come();
  await expect(wish(page)).toBeFocused();
  await expect(projectChoice(page)).toHaveAccessibleName("Project: Engineering pack");

  hold();
  await page.goto(`${orchard.url}?again#/tasks/t-council`);
  await early();
  await page.locator("h1").click();
  come();
  await expect(page.getByRole("navigation", { name: "Where you are" }).getByRole("link", { name: "Engineering pack" })).toBeVisible();
  await expect(wish(page)).toHaveCount(0);
});

test("a new task is one prompt, and after it one sees the Lead at work on it", async ({ page, orchard }) => {
  await orchard.open("tasks/t-council");
  await expect(page.locator("h1")).toHaveText("Say when a council is worth it");
  await page.keyboard.press("Alt+KeyN");
  await expect(wish(page)).toBeFocused();
  await expect(projectChoice(page)).toHaveAccessibleName("Project: Engineering pack");
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.type("Say in one line when a council is worth it");
  // One word says whose plan it uses, and the whole sentence does not stand in the way.
  await expect(send(page)).toHaveAccessibleDescription(/(^| )Claude plan( |$)/);
  await expect(page.getByText(/^(Paid by|On your)/)).toHaveCount(0);
  await page.getByRole("button", { name: /^Who answers: Claude Code/ }).click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "About Claude Code" })).toBeVisible();
  await audit(page);
  await page.keyboard.press("Escape");
  await expect(wish(page)).toHaveValue("Say in one line when a council is worth it");
  await send(page).click();
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=lead\.prj-pack$/);
  await expect(talk(page).getByText("Say in one line when a council is worth it")).toBeVisible();
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ text: "Say in one line when a council is worth it", working: false })]);
  expect(orchard.mock.project("prj-pack").lead!.status).toBe("working");
  await page.goto(`${orchard.url}#/projects/prj-pack/new`);
  await expect(wish(page)).toHaveValue("");
});

test("what is written stays for whichever project one picks", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  await pickProject(page, "Orchard");
  await expect(page).toHaveURL(/#\/projects\/prj-orchard\/new$/);
  await expect(projectChoice(page)).toBeFocused();
  await expect(wish(page)).toHaveValue("Ring only by day");
  await send(page).click();
  await expect(page).toHaveURL(/#\/projects\/prj-orchard\?panel=/);
  expect(sentTo(orchard, PACK)).toEqual([]);
  expect(sentTo(orchard, "/api/projects/prj-orchard/lead/messages")).toEqual([expect.objectContaining({ text: "Ring only by day", working: true })]);
});

test("words for the Lead of one project do not interrupt that of another one before the owner says it again", async ({ page, orchard }) => {
  const [one, other] = ["prj-orchard", "prj-pack"].map((id) => orchard.mock.project(id).lead!);
  Object.assign(other!, { accountId: one!.accountId, status: "working", run: { ...one!.run! } });
  await usually(page, "interrupt");
  await orchard.open("projects/prj-orchard/new");
  await wish(page).fill("Ring only by day");
  await pickProject(page, "Engineering pack");
  await expect(send(page)).toHaveText("Interrupt");
  await send(page).click();
  await expect(page.getByText(/^This is another run than the one that was at work when you wrote this, so nothing was stopped\./)).toBeVisible();
  expect(sentTo(orchard, PACK)).toEqual([]);
  // A tap that comes before anybody could read that sends nothing.
  await page.waitForTimeout(500);
  await send(page).click();
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ interrupt: true })]);
});

test("a project without a Lead gets one with the tap that sends, on the model that the owner chose at the field", async ({ page, orchard }) => {
  orchard.mock.world.leadTalk.delete("prj-pack");
  delete orchard.mock.project("prj-pack").lead;
  await orchard.open("projects/prj-pack/new");
  await expect(page.getByText("Engineering pack has no Lead yet.")).toBeVisible();
  await expect(send(page)).toHaveAccessibleDescription(/Write what you want first\./);
  await wish(page).fill("Ring only by day");
  // Nothing is chosen for them, because it is what starts.
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  await expect(send(page)).toHaveAccessibleDescription(/Choose a model for the Lead first\./);
  await asksFor(page, "GPT Large", "high");
  await expect(page.getByRole("button", { name: /Codex, GPT Large · high/ })).toBeVisible();
  await audit(page);
  expect(orchard.sent()).toEqual([]);
  await send(page).click();
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=lead\.prj-pack$/);
  await expect(talk(page).getByText("Ring only by day")).toHaveCount(1);
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/beginnings"]);
  expect(sentTo(orchard, "/api/beginnings")).toEqual([expect.objectContaining({ projectId: "prj-pack", text: "Ring only by day", accountId: "acc-codex", asks: { model: "gpt-large", effort: "high" } })]);
  expect(sentTo(orchard, "/api/beginnings")[0]).not.toHaveProperty("project");
  // It answers. It never starts by itself before the owner allows that.
  expect(orchard.mock.project("prj-pack").lead).toMatchObject({ status: "working", startsItself: false });
});

test("a Lead that another window made meanwhile gets no second start, and the words stay", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lead = mock.project("prj-pack").lead!;
  delete mock.project("prj-pack").lead;
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  await takes(page, /^Codex/);
  mock.project("prj-pack").lead = lead;
  await send(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "This project has a Lead by now." })).toBeVisible();
  await expect(wish(page)).toHaveValue("Ring only by day");
  mock.changed([], ["prj-pack"]);
  await expect(page.getByRole("button", { name: /^Who answers: Claude Code/ })).toBeVisible();
  await expect(wish(page)).toHaveValue("Ring only by day");
  expect(mock.world.leadTalk.get("prj-pack") ?? []).not.toContainEqual(expect.objectContaining({ text: "Ring only by day" }));
});

test("words that cannot go out stay, say why, and never go out by themselves", async ({ page, orchard }) => {
  const { mock } = orchard;
  const account = mock.world.accounts.find(({ id }) => id === "acc-claude")!;
  Object.assign(account, { available: false, why: "Signed out." });
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  await expect(send(page)).toHaveAccessibleDescription(/Signed out\./);
  await expect(page.getByText("Your words stay here until you send them. Orchard never sends them by itself.")).toBeVisible();
  await audit(page);
  await page.reload();
  await expect(wish(page)).toHaveValue("Ring only by day");
  Object.assign(account, { available: true, why: undefined });
  mock.changed();
  await page.getByRole("button", { name: "I read what changed" }).click();
  await expect(send(page)).not.toHaveAttribute("aria-disabled", "true");
  await expect(page.getByText("Your words stay here")).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(orchard.sent()).toEqual([]);
});

test("what one wrote is there after a reload and in a new window, for the same project, until one signs out", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  await page.goto(`${orchard.url}#/work`);
  await page.reload();
  await expect(page.locator("h1")).toHaveText("All work");
  await page.keyboard.press("Alt+KeyN");
  await expect(projectChoice(page)).toHaveAccessibleName("Project: Engineering pack");
  await expect(wish(page)).toHaveValue("Ring only by day");
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/projects/prj-pack/new`);
  await expect(wish(other)).toHaveValue("Ring only by day");
  await other.close();

  await page.goto(`${orchard.url}#/settings`);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByLabel("One-time code")).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("Ring only by day");
  await orchard.open("projects/prj-pack/new");
  await expect(wish(page)).toHaveValue("");
});

test("the project that is picked after another window opened the same words is there after a reload", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/new");
  await wish(page).fill("Ring only by day");
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/projects/prj-orchard/new`);
  await expect(wish(other)).toHaveValue("Ring only by day");
  await pickProject(page, "Engineering pack");
  await page.goto(`${orchard.url}#/work`);
  await page.reload();
  await expect(page.locator("h1")).toHaveText("All work");
  await page.keyboard.press("Alt+KeyN");
  await expect(projectChoice(page)).toHaveAccessibleName("Project: Engineering pack");
  await expect(wish(page)).toHaveValue("Ring only by day");
  await other.close();
});

test("a second window that was open before keeps the words of the first one, and says that its own would be lost", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/new");
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/projects/prj-pack/new`);
  await expect(wish(other)).toHaveValue("");
  await wish(page).fill("Ring only by day");
  await wish(other).fill("Paint the tower");
  const told = other.getByRole("status").filter({ hasText: "this page is from before" });

  // Orchard starts again, so both pages want to load again once the owner is back.
  orchard.mock.endSessions();
  for (const one of [page, other]) await expect(one.getByLabel("One-time code")).toBeVisible();
  const loaded = page.waitForEvent("load");
  await page.getByLabel("One-time code").fill(orchard.mock.code);
  await page.keyboard.press("Enter");
  await loaded;
  await expect(wish(page)).toHaveValue("Ring only by day");
  await expect(wish(other)).toHaveValue("Paint the tower");
  await expect(told).toContainText("Send what you are writing or copy it, then");
  await wish(page).fill("");
  await wish(other).fill("Paint the tower green");
  await expect(told).toContainText("Nothing is lost if you");
  await other.close();
});

for (const [where, begins] of [["to begin with a Lead", true], ["to a Lead that is there", false]] as const) {
  test(`what another window sends ${where} takes nothing along that was written here, and it says that its own would be lost`, async ({ page, orchard }) => {
    const { mock } = orchard;
    if (begins) delete mock.project("prj-pack").lead;
    await orchard.open("new");
    const other = await page.context().newPage();
    await other.goto(`${orchard.url}#/projects/prj-pack/new`);
    await expect(wish(other)).toHaveValue("");
    await wish(page).fill("Ring only by day");
    await page.getByLabel("Name", { exact: true }).fill("Bells");
    await wish(other).fill("Paint the tower");
    mock.loseAnswers = mock.loseNews = true;
    if (begins) await takes(other, /^Codex/);
    await send(other).click();
    await expect(other.getByText("It is not known whether this arrived.")).toBeVisible();
    // The browser keeps the words that were there first, and nothing of the other ones beside them.
    const asked = other.waitForEvent("dialog").then((dialog) => dialog.accept());
    await other.close({ runBeforeUnload: true });
    await asked;
    mock.loseAnswers = mock.loseNews = false;
    await page.goto(`${orchard.url}?again#/work`);
    await expect(page.locator("h1")).toHaveText("All work");
    await page.keyboard.press("Alt+KeyN");
    await expect(wish(page)).toHaveValue("Ring only by day");
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Bells");
  });
}

test("words that arrive after another window opened them do not come back to be sent again", async ({ page, orchard }) => {
  const message = holdRequest(orchard.mock, "POST", PACK);
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  const kept = () => page.evaluate(() => { const one = localStorage.getItem("orchard.words.2 new task"); return one && Object.keys(JSON.parse(one).beside ?? {}); });
  await send(page).click();
  await message.asked;
  await expect.poll(kept).toContain("sent");
  // This one reads the conversation before they are in it, so it takes them for the owner's to send.
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/projects/prj-pack/new`);
  await expect(wish(other)).toHaveValue("Ring only by day");
  await expect(wish(other)).toBeEnabled();
  await expect.poll(kept).not.toContain("sent");
  message.release();
  await expect(talk(page).getByText("Ring only by day")).toHaveCount(1);
  await expect.poll(kept).toBeNull();
  await other.goto(`${orchard.url}?again#/projects/prj-pack/new`);
  await expect(wish(other)).toBeEnabled();
  await expect(wish(other)).toHaveValue("");
  expect(sentTo(orchard, PACK)).toHaveLength(1);
  await other.close();
});

test("a tap whose words found no room before is there after a reload, for the project that it went to", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("projects/prj-orchard/new");
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/projects/prj-pack/new`);
  await expect(wish(other)).toHaveValue("");
  await wish(page).fill("Ring only by day");
  await wish(other).fill("Paint the tower");
  await wish(page).fill("");
  mock.loseAnswers = mock.loseNews = true;
  await send(other).click();
  await expect(other.getByText("It is not known whether this arrived.")).toBeVisible();
  // Reading the conversation again would tell.
  const { leadTalk } = mock.world;
  leadTalk.set("prj-pack", leadTalk.get("prj-pack")!.slice(0, -1));
  mock.loseAnswers = mock.loseNews = false;
  await other.goto(`${orchard.url}?again#/work`);
  await expect(other.locator("h1")).toHaveText("All work");
  await other.keyboard.press("Alt+KeyN");
  await expect(projectChoice(other)).toHaveAccessibleName("Project: Engineering pack");
  await expect(wish(other)).toHaveValue("Paint the tower");
  await other.close();
});

test("what the owner writes after a refusal is for the project that they are in", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  await page.route(`**${PACK}`, (route) => (route.request().method() === "POST" ? route.fulfill({ status: 409, json: { error: "blocked", message: "Not now." } }) : route.fallback()));
  await send(page).click();
  await expect(page.getByText("Not now.")).toBeVisible();
  const goesFor = () => page.evaluate(() => JSON.parse(localStorage.getItem("orchard.words.2 new task") ?? "{}").in);
  await wish(page).fill("");
  expect(await goesFor()).toBeUndefined();
  await wish(page).fill("Paint the tower");
  await expect.poll(goesFor).toBe("prj-pack");
});

test("signing out takes the words along, also if its answer got lost and the page loads again before it knows", async ({ page, orchard, playwright }) => {
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  const kept = () => page.evaluate(() => JSON.stringify(localStorage));
  expect(await kept()).toContain("Ring only by day");
  await page.goto(`${orchard.url}#/settings`);
  // Not through the page's own browser, which would take the cookie away with the answer.
  const outside = await playwright.request.newContext();
  await page.route("**/api/session", async (route) => {
    const asked = route.request();
    if (asked.method() === "DELETE") expect((await outside.delete(asked.url(), { headers: await asked.allHeaders() })).ok()).toBe(true);
    await route.abort();
  });
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByText("Orchard is not answering.")).toBeVisible();
  await page.reload();
  await page.unroute("**/api/session");
  await expect(page.getByLabel("One-time code")).toBeVisible();
  expect(await kept()).not.toContain("Ring only by day");
  await outside.dispose();
  await orchard.open("projects/prj-pack/new");
  await expect(wish(page)).toHaveValue("");
});

test("until the end of a tap is known, the prompt stays with its project and does not arrive twice", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  orchard.mock.loseAnswers = orchard.mock.loseNews = true;
  await send(page).click();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  await expect(projectChoice(page)).toBeDisabled();
  // Reading the conversation again would tell.
  const { leadTalk } = orchard.mock.world;
  const arrived = leadTalk.get("prj-pack")!;
  leadTalk.set("prj-pack", arrived.slice(0, -1));
  await page.goto(`${orchard.url}#/projects/prj-orchard/new`);
  await expect(page).toHaveURL(/#\/projects\/prj-pack\/new$/);
  await expect(wish(page)).toHaveValue("Ring only by day");
  await expect(wish(page)).toBeDisabled();
  leadTalk.set("prj-pack", arrived);
  orchard.mock.loseAnswers = orchard.mock.loseNews = false;
  orchard.mock.changed([], ["prj-pack"]);
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  await expect(talk(page).getByText("Ring only by day")).toHaveCount(1);
});

test("the prompt for a new task never stops what the Lead does", async ({ page, orchard }) => {
  expect(orchard.mock.project("prj-orchard").lead!.status).toBe("working");
  const prompt = page.getByRole("region", { name: "Write to the Lead" });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  await orchard.open("projects/prj-orchard/new");
  await expect(prompt.getByRole("button", { name: SEND })).toHaveAttribute("aria-disabled", "true");
  await expect(stop).toHaveCount(0);
  await orchard.open("threads/h1/task?project=prj-orchard");
  await expect(stop).toHaveCount(0);
  const queue = prompt.getByRole("button", { name: "Queue", exact: true });
  await expect(queue).toHaveAccessibleDescription(/The Lead gets this thread to read/);
  await queue.click();
  await expect.poll(() => orchard.sent()).toEqual([{
    path: "/api/projects/prj-orchard/lead/messages",
    body: expect.objectContaining({ working: true, text: "Make a task of this thread.", thread: { threadId: "h1", newest: 2 } }),
  }]);
  expect(orchard.sent()[0]!.body).not.toHaveProperty("interrupt");
  expect(orchard.sent()[0]!.body).not.toHaveProperty("steer");
});

test("a tap whose end nobody knows belongs to its project, also once that has no Lead any more", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  orchard.mock.loseAnswers = orchard.mock.loseNews = true;
  await send(page).click();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  orchard.mock.loseAnswers = orchard.mock.loseNews = false;
  // It did not arrive.
  orchard.mock.world.leadTalk.delete("prj-pack");
  delete orchard.mock.project("prj-pack").lead;
  orchard.mock.changed([], ["prj-pack"]);
  await expect(page.getByText("Engineering pack has no Lead yet.")).toBeVisible();
  await pickProject(page, "Orchard");
  await expect(wish(page)).toBeEnabled();
  await expect(wish(page)).toHaveValue("Ring only by day");
  await expect(page.getByText("It is not known whether this arrived.")).toHaveCount(0);
});

test("a tap that arrived is found from another project too, also once its own has no Lead any more", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  mock.loseAnswers = mock.loseNews = true;
  await send(page).click();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  delete mock.project("prj-pack").lead;
  mock.loseAnswers = mock.loseNews = false;
  // Loaded anew, because the page before still knew the Lead.
  await page.goto("about:blank");
  await orchard.open("projects/prj-orchard/new");
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  await expect(talk(page).getByText("Ring only by day")).toHaveCount(1);
  await orchard.open("projects/prj-pack/new");
  await expect(wish(page)).toHaveValue("");
});

test("what costs money for each use, and what is in the way, stands in front of the button", async ({ page, orchard }) => {
  const account = orchard.mock.world.accounts.find(({ id }) => id === "acc-claude")!;
  account.pays = "Your own key. About $3 for an hour.";
  account.byUse = { mark: "m", number: 1 };
  account.billed = "by_use";
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  await expect(page.getByText("Paid by use", { exact: true })).toBeVisible();
  // Whose bill it is stands behind the name.
  await expect(await picker(page)).toContainText("Your own key. About $3 for an hour.");
  await page.keyboard.press("Escape");
  account.available = false;
  account.why = "Signed out.";
  await page.reload();
  await expect(wish(page)).toHaveValue("Ring only by day");
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  await expect(send(page)).toHaveAccessibleDescription(/Signed out\./);
});

test("without words the prompt starts nothing, also when older messages wait", async ({ page, orchard }) => {
  orchard.mock.leftForLead("prj-pack", "Fold the list");
  await orchard.open("projects/prj-pack/new");
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  await expect(send(page)).toHaveAccessibleDescription(/Write what you want first/);
  await wish(page).fill("Ring only by day");
  await expect(send(page)).not.toHaveAttribute("aria-disabled", "true");
});

test("a conversation that cannot be read says so where the button would be", async ({ page, orchard }) => {
  await page.route(`**${PACK}`, (route) => route.fulfill({ status: 403, json: { error: "forbidden", message: "Not for this session." } }));
  await orchard.open("projects/prj-pack/new");
  await expect(page.getByRole("region", { name: "Write to the Lead" })).toContainText("Not for this session.");
  await expect(send(page)).toHaveCount(0);
});

test("each list of the Lead says for which message it is, and all that wait can be found", async ({ page, orchard }) => {
  const { mock } = orchard;
  for (const [i, text] of ["Ring only by day", "Fold the list"].entries()) {
    mock.leftForLead("prj-pack", text);
    mock.proposes({ projectId: "prj-pack", message: { n: i + 1, text } });
  }
  await orchard.open("projects/prj-pack?panel=lead.prj-pack");
  const lists = page.getByRole("link", { name: "Read its list of new tasks and decide" });
  const where = phone() ? lists : page.getByRole("complementary").getByRole("link", { name: "Read its list of new tasks and decide" });
  await expect(where).toHaveCount(2);
  await where.last().click();
  await expect(page).toHaveURL(/proposal\?message=2$/);
  await expect(page.getByText("For your message “Fold the list”")).toBeVisible();
  const others = page.getByRole("region", { name: "Other lists that wait" });
  await expect(others.getByRole("link")).toHaveCount(1);
  await others.getByRole("link", { name: /Ring only by day/ }).click();
  await expect(page.getByText("For your message “Ring only by day”")).toBeVisible();
  await page.goto(`${orchard.url}#/projects/prj-pack/proposal?message=99`);
  await expect(page.getByText("The list for this message is not here any more.")).toBeVisible();
  await expect(others.getByRole("link")).toHaveCount(2);
});
