import type { Page } from "@playwright/test";
import { audit, expect, test, type Orchard } from "./orchard.ts";

// A new task is one prompt to the Lead of its project.

const PACK = "/api/projects/prj-pack/lead/messages";
const phone = () => test.info().project.name === "phone";
const wish = (page: Page) => page.getByLabel("What should be done?");
const project = (page: Page) => page.getByLabel("Project", { exact: true });
const send = (page: Page) => page.getByRole("button", { name: "Send", exact: true });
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
  await expect(project(page)).toHaveValue("prj-pack");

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
  await expect(project(page)).toHaveValue("prj-pack");
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.type("Say in one line when a council is worth it");
  // What it costs is known, so it does not stand in the way.
  await expect(page.getByText(/^Paid by/)).toHaveCount(0);
  await page.getByRole("button", { name: /^Claude Code, / }).click();
  await expect(page.getByRole("dialog").getByText(/^Paid by: Your Claude plan/)).toBeVisible();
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
  await project(page).focus();
  await project(page).selectOption({ label: "Orchard" });
  await expect(page).toHaveURL(/#\/projects\/prj-orchard\/new$/);
  await expect(project(page)).toBeFocused();
  await expect(wish(page)).toHaveValue("Ring only by day");
  await send(page).click();
  await expect(page).toHaveURL(/#\/projects\/prj-orchard\?panel=/);
  expect(sentTo(orchard, PACK)).toEqual([]);
  expect(sentTo(orchard, "/api/projects/prj-orchard/lead/messages")).toEqual([expect.objectContaining({ text: "Ring only by day", working: true })]);
});

test("whoever writes the task themselves takes their words along, and loses none that are in the form", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  await page.getByRole("link", { name: "Write it myself" }).click();
  await expect(page.locator("h1")).toHaveText("Write a task");
  await expect(page.getByLabel("Outcome")).toHaveValue("Ring only by day");
  await page.goBack();
  await expect(wish(page)).toHaveValue("");
  await wish(page).fill("Ring twice");
  await page.getByRole("link", { name: "Write it myself" }).click();
  await expect(page.getByLabel("Outcome")).toHaveValue("Ring only by day");
  await page.goBack();
  await expect(wish(page)).toHaveValue("Ring twice");
  expect(orchard.sent()).toEqual([]);
});

test("a project without a Lead gets one right there, and what was written is still there", async ({ page, orchard }) => {
  // It did not arrive.
  orchard.mock.world.leadTalk.delete("prj-pack");
  delete orchard.mock.project("prj-pack").lead;
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  await expect(page.getByRole("heading", { name: "Engineering pack has no Lead yet" })).toBeVisible();
  await expect(send(page)).toHaveCount(0);
  await page.getByRole("radio", { name: /^Codex/ }).check();
  await audit(page);
  await page.getByRole("button", { name: "Make it the Lead" }).click();
  await expect(wish(page)).toBeFocused();
  await expect(wish(page)).toHaveValue("Ring only by day");
  await send(page).click();
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  expect(sentTo(orchard, PACK)).toHaveLength(1);
});

test("who writes while the new Lead is on its way goes on in the same place once it is there", async ({ page, orchard }) => {
  orchard.mock.world.leadTalk.delete("prj-pack");
  delete orchard.mock.project("prj-pack").lead;
  await orchard.open("projects/prj-pack/new");
  let arrive = () => {};
  const free = new Promise<void>((done) => (arrive = done));
  await page.route("**/api/projects", async (route) => { await free; await route.continue(); });
  await page.getByRole("radio", { name: /^Codex/ }).check();
  await page.getByRole("button", { name: "Make it the Lead" }).click();
  // The field stands there already, and the Lead puts another one in its place.
  await expect(wish(page)).toBeFocused();
  await page.keyboard.type("Ring by day");
  for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowLeft");
  await expect(send(page)).toHaveCount(0);
  arrive();
  await expect(send(page)).toBeVisible();
  await expect(wish(page)).toBeFocused();
  await page.keyboard.type(" only");
  await expect(wish(page)).toHaveValue("Ring only by day");
});

test("until the end of a tap is known, the prompt stays with its project and does not arrive twice", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  orchard.mock.loseAnswers = orchard.mock.loseNews = true;
  await send(page).click();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  await expect(project(page)).toBeDisabled();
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
  for (const at of ["projects/prj-orchard/new", "threads/h1/task?project=prj-orchard"]) {
    await orchard.open(at);
    await expect(page.getByRole("region", { name: "Write to the Lead" }).getByRole("button", { name: "Send", exact: true })).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  }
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
  await expect(page.getByRole("heading", { name: "Engineering pack has no Lead yet" })).toBeVisible();
  await project(page).selectOption("prj-orchard");
  await expect(wish(page)).toBeEnabled();
  await expect(wish(page)).toHaveValue("Ring only by day");
  await expect(page.getByText("It is not known whether this arrived.")).toHaveCount(0);
});

test("what costs money for each use, and what is in the way, stands in front of the button", async ({ page, orchard }) => {
  const account = orchard.mock.world.accounts.find(({ id }) => id === "acc-claude")!;
  account.pays = "Your own key. About $3 for an hour.";
  account.byUse = { mark: "m", number: 1 };
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  await expect(page.getByText("Costs money: Your own key. About $3 for an hour.")).toBeVisible();
  account.available = false;
  account.why = "Signed out.";
  await page.reload();
  await wish(page).fill("Ring only by day");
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

test("the form in another tab takes no words away from this one", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  const other = page.context().waitForEvent("page");
  await page.getByRole("link", { name: "Write it myself" }).click({ modifiers: ["ControlOrMeta"] });
  await (await other).close();
  await expect(wish(page)).toHaveValue("Ring only by day");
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
