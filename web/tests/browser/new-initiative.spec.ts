// Guards tap, data: one tap makes the initiative and gives the words to its Lead, or does nothing, and nothing is made twice
import type { Locator, Page } from "@playwright/test";
import { addProject, asBefore, audit, expect, pick, pickProject, projectChoice, reads, sendAs, SEND, takes, test, type Orchard } from "./orchard.ts";

// A new initiative is a prompt too. One tap makes it and gives the owner's words to the Lead, or does nothing.

const phone = () => test.info().project.name === "phone";
const TO_LEAD = "/api/projects/prj-orchard/lead/messages";
const TAP = "/api/beginnings";
const WORDS = "Nobody is woken up at night, because alarms wait for the morning";
const wish = (page: Page) => page.getByLabel("What do you want to reach?");
const name = (page: Page) => page.getByLabel("Name of the initiative");
const send = (page: Page | Locator) => page.getByRole("button", { name: SEND });
const taps = (orchard: Orchard) => orchard.sent().map(({ path, body }) => ({ path, body }));
const made = ({ mock }: Orchard, called: string) => mock.initiatives.filter((one) => one.name === called);
/** The page of the initiative, with the thread of the Lead beside it, or in front of it on a phone. */
const there = async (page: Page, words: string, called: string) => {
  await expect(page).toHaveURL(/#\/initiatives\/[^/?]+\?panel=lead\./);
  await expect(page.getByRole("group", { name: "You" }).last()).toContainText(words);
  await expect(page.getByRole("group", { name: "You" }).last()).toContainText(`For the initiative ${called}`);
  if (!phone()) await expect(page.getByRole("heading", { level: 1 })).toHaveText(called);
};

for (const colorScheme of ["light", "dark"] as const) {
  test(`one tap makes an initiative out of the owner's words, and its Lead reads them, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await orchard.open("projects/prj-orchard");
    await pick(page, "New initiative");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("New initiative");
    await expect(wish(page)).toBeFocused();
    await expect(projectChoice(page)).toHaveAccessibleName("Project: Orchard");
    await expect(name(page)).toHaveValue("");
    await expect(send(page)).toHaveAccessibleDescription(/Write what you want to reach first\./);
    await audit(page);
    await wish(page).fill(WORDS);
    await expect(name(page)).toHaveValue("Nobody is woken up");
    await name(page).fill(" Quiet nights ");
    await audit(page);
    // Until the tap nothing is made.
    expect(taps(orchard)).toEqual([]);
    await send(page).click();
    await there(page, WORDS, "Quiet nights");
    expect(taps(orchard)).toEqual([{ path: TO_LEAD, body: expect.objectContaining({ text: WORDS, newInitiative: { name: "Quiet nights", goal: WORDS, reachedWhen: "" } }) }]);
    expect(made(orchard, "Quiet nights")).toMatchObject([{ projectId: "prj-orchard", goal: WORDS }]);
    // Nothing of it is left for the next one.
    await page.goto(`${orchard.url}#/projects/prj-orchard/new-initiative`);
    await expect(wish(page)).toHaveValue("");
    await expect(name(page)).toHaveValue("");
  });
}

test("the rest is folded, and all of it waits for the owner, also after a reload", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/new-initiative");
  await expect(page.getByLabel("Reached when")).toHaveCount(0);
  await wish(page).fill(WORDS);
  await name(page).fill("Quiet nights");
  await page.getByText("More, if you like").click();
  await page.getByLabel("Reached when").fill("A month without a call.");
  await page.getByRole("button", { name: "Wanted by: No day" }).click();
  const calendar = page.getByRole("dialog", { name: "Wanted by" });
  await calendar.getByRole("button", { name: "The next month" }).click();
  await calendar.locator("[data-day]", { hasText: /^15$/ }).click();
  await expect(calendar).toHaveCount(0);
  await audit(page);
  await page.goto(`${orchard.url}#/work`);
  await page.goBack();
  await expect(wish(page)).toHaveValue(WORDS);
  await page.reload();
  await expect(wish(page)).toHaveValue(WORDS);
  await expect(name(page)).toHaveValue("Quiet nights");
  await expect(page.getByLabel("Reached when")).toHaveValue("A month without a call.");
  await expect(page.getByRole("button", { name: /^Wanted by: 15 / })).toBeVisible();
  // Nothing goes out by itself.
  expect(taps(orchard)).toEqual([]);
  await send(page).click();
  await there(page, WORDS, "Quiet nights");
  expect(taps(orchard).at(-1)!.body).toMatchObject({ newInitiative: { reachedWhen: "A month without a call.", wantedBy: expect.stringMatching(/^\d{4}-\d\d-15$/) } });
});

test("the name is a guess until the owner writes one, and what cannot be made says why", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/new-initiative");
  await wish(page).fill("Calm nights");
  await expect(name(page)).toHaveValue("Calm nights");
  await expect(name(page)).toHaveAccessibleDescription(/^Orchard guessed it\./);
  await name(page).fill("");
  await expect(send(page)).toHaveAccessibleDescription(/Give the initiative a name\./);
  // Whoever goes away from an empty name gets the guess again.
  await wish(page).focus();
  await expect(name(page)).toHaveValue("Calm nights");
  // Words that name nothing still make one.
  await wish(page).fill("Yes, do it");
  await expect(name(page)).toHaveValue("New initiative");
  await name(page).fill("N".repeat(81));
  await expect(send(page)).toHaveAccessibleDescription(/The name has 81 characters\. At most 80 are possible\./);
  // The Host counts characters, and this one has two parts.
  await name(page).fill("😀".repeat(80));
  await expect(send(page)).toHaveAttribute("aria-disabled", "false");
  await wish(page).fill("g".repeat(1201));
  await expect(send(page)).toHaveAccessibleDescription(/What you wrote has 1201 characters\. At most 1200 are possible, because it is also the goal of the initiative\./);
});

test("in a project without a Lead the owner chooses its model here, and the same tap makes both", async ({ page, orchard }) => {
  delete orchard.mock.project("prj-pack").lead;
  await orchard.open("projects/prj-pack/new-initiative");
  await wish(page).fill("Anybody can write a pack");
  await expect(send(page)).toHaveAccessibleDescription(/Choose a model for the Lead first\./);
  await takes(page, /^Codex/);
  await audit(page);
  const called = await name(page).inputValue();
  await name(page).fill("");
  await expect(send(page)).toHaveAccessibleDescription(/Give the initiative a name\./);
  await name(page).fill(called);
  await send(page).click();
  await there(page, "Anybody can write a pack", "Anybody can write a pack");
  expect(taps(orchard)).toEqual([{ path: TAP, body: expect.objectContaining({ projectId: "prj-pack", text: "Anybody can write a pack", newInitiative: { name: "Anybody can write a pack", goal: "Anybody can write a pack", reachedWhen: "" } }) }]);
});

test("it can be for a new project, and the words go along when the owner picks another one", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/new-initiative");
  await wish(page).fill("Cook more at home");
  await addProject(page);
  await expect(page).toHaveURL(/#\/new-initiative$/);
  await expect(wish(page)).toBeFocused();
  await expect(wish(page)).toHaveValue("Cook more at home");
  // What one wants to reach is often a whole sentence.
  await wish(page).fill("Nobody is woken up at night by something that can wait");
  await expect(page.getByLabel("Name of the project")).toHaveValue("");
  await wish(page).fill("Cook more at home");
  await page.getByLabel("Name of the project").fill("Kitchen");
  await expect(page.getByText("Name an initiative, if you like")).toHaveCount(0);
  await takes(page, /^Codex/);
  await audit(page);
  await pickProject(page, "Orchard");
  await expect(page).toHaveURL(/#\/projects\/prj-orchard\/new-initiative$/);
  await expect(wish(page)).toHaveValue("Cook more at home");
  await addProject(page);
  await page.getByRole("button", { name: "Create and send" }).click();
  await there(page, "Cook more at home", "Cook more at home");
  expect(taps(orchard)).toEqual([{ path: TAP, body: expect.objectContaining({ project: { name: "Kitchen", folder: "/Users/drew/code/kitchen" }, newInitiative: expect.objectContaining({ name: "Cook more at home" }) }) }]);
});

test("a tap whose answer was lost makes one initiative, and the page goes on to it", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("projects/prj-orchard/new-initiative");
  await wish(page).fill("Calm nights");
  const pendingChange = mock.holdChange();
  await send(page).click();
  await pendingChange.asked;
  await expect(wish(page)).toBeDisabled();
  await expect(name(page)).toBeDisabled();
  pendingChange.release();
  await there(page, "Calm nights", "Calm nights");
  await page.goto(`${orchard.url}#/projects/prj-orchard/new-initiative`);
  await wish(page).fill("Calm days");
  mock.loseAnswers = true;
  await send(page).click();
  await expect.poll(() => made(orchard, "Calm days").length).toBe(1);
  mock.loseAnswers = false;
  await there(page, "Calm days", "Calm days");
  expect(made(orchard, "Calm days")).toHaveLength(1);
  await page.goto(`${orchard.url}#/projects/prj-orchard/new-initiative`);
  await expect(wish(page)).toHaveValue("");
});

test("the same words for another initiative are not taken for a tap whose end nobody knows", async ({ page, orchard }) => {
  const { mock } = orchard;
  const { leadTalk } = mock.world;
  await orchard.open("projects/prj-orchard/new-initiative");
  await wish(page).fill("Calm nights");
  mock.loseAnswers = mock.loseNews = true;
  await send(page).click();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  const arrived = leadTalk.get("prj-orchard")!;
  const own = arrived.at(-1)!;
  leadTalk.set("prj-orchard", [...arrived.slice(0, -1), { ...own, initiative: { initiativeId: "i-handoff", name: "Something else" } }]);
  mock.loseAnswers = mock.loseNews = false;
  await reads(page, TO_LEAD, () => mock.changed([], ["prj-orchard"]));
  await expect(wish(page)).toHaveValue("Calm nights");
  leadTalk.set("prj-orchard", arrived);
  await reads(page, TO_LEAD, () => mock.changed([], ["prj-orchard"]));
  await there(page, "Calm nights", "Calm nights");
  expect(page.url()).toContain(made(orchard, "Calm nights")[0]!.id);
});

test("a lost tap to a Lead that is there stays the very same one after a reload, also if its initiative has another name by now", async ({ page, orchard }) => {
  const { mock } = orchard;
  const unknown = page.getByText("It is not known whether this arrived.");
  await orchard.open("projects/prj-orchard/new-initiative");
  const sent: string[] = [];
  page.on("request", (one) => { if (one.method() === "POST" && one.url().endsWith(TO_LEAD)) sent.push(JSON.stringify(one.postDataJSON())); });
  await wish(page).fill("Calm nights");
  mock.loseAnswers = mock.loseNews = true;
  await send(page).click();
  await expect(unknown).toBeVisible();
  const own = mock.world.leadTalk.get("prj-orchard")!.at(-1)!;
  own.initiative!.name = made(orchard, "Calm nights")[0]!.name = "Quiet nights";
  mock.loseAnswers = mock.loseNews = false;
  await page.reload();
  await expect(unknown).toBeVisible();
  for (const one of [wish(page), name(page), projectChoice(page)]) await expect(one).toBeDisabled();
  await send(page).click();
  await there(page, "Calm nights", "Quiet nights");
  // The page sent it twice. Chrome sends one again by itself when its connection breaks, so the Host can get more of them.
  expect(sent).toHaveLength(2);
  expect(new Set([...sent, ...taps(orchard).map(({ body }) => JSON.stringify(body))]).size).toBe(1);
  expect(made(orchard, "Calm nights")).toEqual([]);
  expect(made(orchard, "Quiet nights")).toHaveLength(1);
});

test("a message in the Lead's thread does not end a lost tap for an initiative", async ({ page, orchard }) => {
  test.skip(phone(), "One of the two is on the screen there.");
  const { mock } = orchard;
  const unknown = page.getByText("It is not known whether this arrived.");
  await orchard.open("projects/prj-orchard/new-initiative?panel=lead.prj-orchard");
  await wish(page).fill("Calm nights");
  const prompt = page.getByRole("region", { name: "Write to the Lead" }).filter({ has: wish(page) });
  mock.loseAnswers = mock.loseNews = true;
  await send(prompt).click();
  await expect(unknown).toBeVisible();
  // With another name the page does not know it again by itself.
  const own = mock.world.leadTalk.get("prj-orchard")!.at(-1)!;
  own.initiative!.name = made(orchard, "Calm nights")[0]!.name = "Quiet nights";
  mock.loseAnswers = mock.loseNews = false;
  await page.reload();
  const thread = page.getByRole("complementary", { name: "The Lead" });
  await thread.getByRole("textbox", { name: "Write to the Lead" }).fill("Something else");
  await send(thread).click();
  await expect(thread.getByRole("region", { name: "Not read yet" }).getByText("Something else")).toBeVisible();
  await expect(unknown).toBeVisible();
  await send(prompt).click();
  await expect(page).toHaveURL(new RegExp(`#/initiatives/${own.initiative!.initiativeId}\\?panel=lead\\.`));
  expect(made(orchard, "Calm nights")).toEqual([]);
  expect(made(orchard, "Quiet nights")).toHaveLength(1);
});

/** A tap whose answer is lost, and then the project has no Lead any more. */
const losesItsLead = async (page: Page, { mock, open }: Orchard) => {
  await open("projects/prj-pack/new-initiative");
  await wish(page).fill("Calm nights");
  mock.loseAnswers = mock.loseNews = true;
  await send(page).click();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  delete mock.project("prj-pack").lead;
  mock.loseAnswers = mock.loseNews = false;
};

test("a lost tap that arrived is found also if the project has no Lead any more", async ({ page, orchard }) => {
  await losesItsLead(page, orchard);
  await page.reload();
  await there(page, "Calm nights", "Calm nights");
  expect(made(orchard, "Calm nights")).toHaveLength(1);
});

test("without the Lead and with another name of the initiative the very same tap can go out again, and makes nothing twice", async ({ page, orchard }) => {
  await losesItsLead(page, orchard);
  const { initiative } = orchard.mock.world.leadTalk.get("prj-pack")!.at(-1)!;
  initiative!.name = made(orchard, "Calm nights")[0]!.name = "Quiet nights";
  await page.reload();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  for (const one of [wish(page), name(page), projectChoice(page)]) await expect(one).toBeDisabled();
  await send(page).click();
  await there(page, "Calm nights", "Quiet nights");
  expect(made(orchard, "Calm nights")).toEqual([]);
  expect(made(orchard, "Quiet nights")).toHaveLength(1);
});

/** The session ends right before the next tap, and the page only hears it from the answer to that. */
const endsBeforeTheTap = async (page: Page, { mock }: Orchard) => {
  let heard = () => {}, ended = false;
  const answered = new Promise<void>((go) => { heard = go; });
  await page.route("**/api/session", async (route) => { if (ended) await answered; await route.fallback(); });
  await page.route(/\/lead\/messages$|\/beginnings$/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    ended = true;
    mock.endSessions();
    const answer = await route.fetch();
    expect(answer.status()).toBe(401);
    await route.fulfill({ response: answer });
    heard();
  });
  return async () => {
    await expect(page.getByLabel("One-time code")).toBeVisible();
    await page.unrouteAll();
    await page.getByLabel("One-time code").fill(mock.code);
    await page.getByRole("button", { name: "Sign in" }).click();
  };
};
for (const [what, project, before, after] of [
  ["to a Lead", "prj-orchard", () => {}, () => {}],
  ["to a Lead that has gone since", "prj-pack", () => {}, (mock: Orchard["mock"]) => { delete mock.project("prj-pack").lead; }],
  ["that makes a Lead", "prj-pack", (mock: Orchard["mock"]) => { delete mock.project("prj-pack").lead; mock.world.leadTalk.delete("prj-pack"); }, () => {}],
] as const) test(`a lost tap ${what} makes one initiative, also if the session has ended when it goes out again`, async ({ page, orchard }) => {
  const { mock } = orchard;
  const unknown = page.getByText("It is not known whether this arrived.");
  before(mock);
  await orchard.open(`projects/${project}/new-initiative`);
  await wish(page).fill("Calm nights");
  if (what === "that makes a Lead") await takes(page, /^Codex/);
  mock.loseAnswers = mock.loseNews = true;
  await send(page).click();
  await expect(unknown).toBeVisible();
  after(mock);
  // With another name the page does not know it again by itself.
  mock.world.leadTalk.get(project)!.at(-1)!.initiative!.name = made(orchard, "Calm nights")[0]!.name = "Quiet nights";
  mock.loseAnswers = mock.loseNews = false;
  const signIn = await endsBeforeTheTap(page, orchard);
  await send(page).click();
  await signIn();
  // Nobody looked at it, so nothing is known now that was not known before.
  await expect(unknown).toBeVisible();
  await expect(wish(page)).toHaveValue("Calm nights");
  await expect(wish(page)).toBeDisabled();
  await send(page).click();
  await there(page, "Calm nights", "Quiet nights");
  expect(made(orchard, "Calm nights")).toEqual([]);
  expect(made(orchard, "Quiet nights")).toHaveLength(1);
});

test("a first tap that meets an ended session did not happen, so its words are free again", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/new-initiative");
  await wish(page).fill("Calm nights");
  const signIn = await endsBeforeTheTap(page, orchard);
  await send(page).click();
  await signIn();
  await expect(wish(page)).toBeEnabled();
  await expect(wish(page)).toHaveValue("Calm nights");
  await expect(page.getByText("It is not known whether this arrived.")).toHaveCount(0);
  await send(page).click();
  await there(page, "Calm nights", "Calm nights");
  expect(made(orchard, "Calm nights")).toHaveLength(1);
});

test("a lost tap that did not arrive gives the words back once a project without its Lead refuses it", async ({ page, orchard }) => {
  await page.route("**/lead/messages", (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
  await losesItsLead(page, orchard);
  await page.unroute("**/lead/messages");
  // It belongs to its project until then, also if the owner looks at another one first.
  await page.goto("about:blank");
  await orchard.open("projects/prj-orchard/new-initiative");
  await expect(page).toHaveURL(/#\/projects\/prj-pack\/new-initiative$/);
  await expect(wish(page)).toBeDisabled();
  await send(page).click();
  await expect(page.getByText("This project has no Lead.")).toBeVisible();
  await expect(wish(page)).toBeEnabled();
  await expect(wish(page)).toHaveValue("Calm nights");
  await takes(page, /^Codex/);
  await send(page).click();
  await there(page, "Calm nights", "Calm nights");
  expect(taps(orchard).at(-1)!.path).toBe(TAP);
  expect(made(orchard, "Calm nights")).toHaveLength(1);
});

test("whoever lets go of a lost tap can change the words again, also after a reload", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("projects/prj-orchard/new-initiative");
  await wish(page).fill("Calm nights");
  // It never reaches the Host.
  await page.route(`**${TO_LEAD}`, (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
  await send(page).click();
  await expect(page.getByRole("button", { name: "Change it" })).toBeVisible();
  await page.unroute(`**${TO_LEAD}`);
  await page.reload();
  await page.getByRole("button", { name: "Change it" }).click();
  await wish(page).fill("Calm days");
  await expect(name(page)).toHaveValue("Calm days");
  await send(page).click();
  await there(page, "Calm days", "Calm days");
  expect(mock.initiatives.filter(({ name }) => name.startsWith("Calm"))).toHaveLength(1);
});

test("a tap that arrived leaves alone what another window began meanwhile", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("projects/prj-orchard/new-initiative");
  await wish(page).fill("Calm nights");
  await name(page).fill("Quiet nights");
  mock.loseAnswers = mock.loseNews = true;
  await send(page).click();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  await page.evaluate(() => {
    const place = Object.keys(localStorage).find((key) => key.endsWith(" new initiative"))!;
    localStorage.setItem(place, JSON.stringify({ ...JSON.parse(localStorage.getItem(place)!), value: { goal: "Fewer bells" }, mark: "of another window" }));
  });
  mock.loseAnswers = mock.loseNews = false;
  mock.changed([], ["prj-orchard"]);
  await there(page, "Calm nights", "Quiet nights");
  await page.goto(`${orchard.url}#/projects/prj-orchard/new-initiative`);
  await page.reload();
  await expect(wish(page)).toHaveValue("Fewer bells");
  await expect(name(page)).toHaveValue("Fewer bells");
});

for (const lead of ["the Lead", "a new Lead"]) test(`a tap to ${lead} that arrived leaves alone what another window wrote, also after a reload`, async ({ page, orchard }) => {
  const { mock } = orchard;
  if (lead === "a new Lead") delete mock.project("prj-pack").lead;
  await orchard.open("projects/prj-pack/new-initiative");
  await wish(page).fill("Calm nights");
  if (lead === "a new Lead") await takes(page, /^Codex/);
  mock.loseAnswers = mock.loseNews = true;
  await send(page).click();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  await page.evaluate(() => {
    const place = Object.keys(localStorage).find((key) => key.endsWith(" new initiative"))!;
    localStorage.setItem(place, JSON.stringify({ ...JSON.parse(localStorage.getItem(place)!), value: { goal: "Fewer bells" }, mark: "of another window" }));
  });
  // Else the page could hear that it arrived and go on by itself, in the middle of being loaded again.
  await page.goto("about:blank");
  mock.loseAnswers = mock.loseNews = false;
  await orchard.open("projects/prj-pack/new-initiative");
  await there(page, "Calm nights", "Calm nights");
  expect(made(orchard, "Calm nights")).toHaveLength(1);
  await page.goto(`${orchard.url}#/projects/prj-pack/new-initiative`);
  await expect(wish(page)).toHaveValue("Fewer bells");
});

test("without a Lead a lost tap is found also after a reload, and nothing is made twice", async ({ page, orchard }) => {
  const { mock } = orchard;
  const unknown = page.getByText("It is not known whether this arrived.");
  delete mock.project("prj-pack").lead;
  const { hear } = await asBefore(page, "**/api/projects");
  await orchard.open("projects/prj-pack/new-initiative");
  await wish(page).fill("Calm nights");
  await takes(page, /^Codex/);
  mock.loseAnswers = mock.loseNews = true;
  await send(page).click();
  await expect(unknown).toBeVisible();
  for (const one of [wish(page), name(page), projectChoice(page)]) await expect(one).toBeDisabled();
  await audit(page);
  mock.loseAnswers = mock.loseNews = false;
  await page.reload();
  // It hears of the Lead only now, or it could go on in the moment in which it is loaded again.
  await expect(unknown).toBeVisible();
  await expect(name(page)).toBeDisabled();
  await hear();
  mock.changed();
  await there(page, "Calm nights", "Calm nights");
  expect(made(orchard, "Calm nights")).toHaveLength(1);
});

test("while the Lead cannot start nothing is made, the words stay, and the field says what they wait for", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lead = mock.project("prj-orchard").lead!;
  lead.status = "idle";
  Object.assign(lead.run!, { ending: "finished", endedAt: new Date().toISOString() });
  await orchard.open("projects/prj-orchard/new-initiative");
  await wish(page).fill("Calm nights");
  const account = mock.world.accounts.find(({ id }) => id === lead.accountId)!;
  account.available = false;
  account.why = "Sign in again.";
  mock.changed();
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  await page.reload();
  await expect(wish(page)).toHaveValue("Calm nights");
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  await expect(send(page)).toHaveAccessibleDescription(/Sign in again\./);
  await expect(page.getByText("Your words stay here until you send them. Orchard never sends them by itself.")).toBeVisible();
  await audit(page);
  account.available = true;
  delete account.why;
  mock.changed();
  // Another state of who pays is read first.
  await page.getByRole("button", { name: "I read what changed" }).click();
  await expect(send(page)).toHaveAttribute("aria-disabled", "false");
  expect(taps(orchard)).toEqual([]);
  expect(made(orchard, "Calm nights")).toEqual([]);
});

test("a Lead at work gets the words later, and the initiative is there at once", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lead = mock.project("prj-orchard").lead!;
  lead.status = "working";
  lead.run = { generation: 7, accountId: lead.accountId, startedAt: new Date().toISOString(), ownLogins: false, publication: 0, revision: 0 };
  await orchard.open("projects/prj-orchard/new-initiative");
  await wish(page).fill("Calm nights");
  await send(page).click();
  await there(page, "Calm nights", "Calm nights");
  expect(taps(orchard)).toEqual([{ path: TO_LEAD, body: expect.objectContaining({ working: true, generation: 7 }) }]);
  expect(lead.run.generation).toBe(7);
});

test("the words for a new initiative can interrupt the Lead at work, and the same tap makes it", async ({ page, orchard }) => {
  const lead = orchard.mock.project("prj-orchard").lead!;
  expect(lead.status).toBe("working");
  await orchard.open("projects/prj-orchard/new-initiative");
  await wish(page).fill("Calm nights");
  await sendAs(page, "Interrupt");
  await there(page, "Calm nights", "Calm nights");
  await expect(page.getByText("You interrupted it. It goes on with your words as soon as its end is confirmed.")).toBeVisible();
  expect(taps(orchard)).toEqual([{ path: TO_LEAD, body: expect.objectContaining({ interrupt: true, text: "Calm nights", newInitiative: { name: "Calm nights", goal: "Calm nights", reachedWhen: "" } }) }]);
  expect(made(orchard, "Calm nights")).toHaveLength(1);
});

test.describe("while the network fails", () => {
  // A service worker taking over can let the first POST go past the route.
  test.use({ serviceWorkers: "block" });
  test("another completion criterion does not settle a new initiative", async ({ page, browser, orchard }) => {
    const route = "projects/prj-orchard/new-initiative";
    const write = async (on: Page, reached: string) => {
      await wish(on).fill("Calm nights");
      await on.getByText("More, if you like").click();
      await on.getByLabel("Reached when").fill(reached);
      await send(on).click();
    };
    await orchard.open(route);
    await page.route(`**${TO_LEAD}`, (route) => route.request().method() === "POST" ? route.abort() : route.continue());
    await write(page, "One quiet month");
    const unknown = page.getByText("It is not known whether this arrived.");
    await expect(unknown).toBeVisible();
    orchard.mock.loseNews = true;
    const other = await browser.newPage();
    try {
      await other.goto(`${orchard.url}#code=${orchard.mock.code}`);
      await expect(other.locator("#main")).toBeVisible();
      await other.goto(`${orchard.url}#/${route}`);
      await write(other, "One quiet week");
      await expect(other).toHaveURL(/#\/initiatives\//);
    } finally {
      await other.close();
    }
    expect(made(orchard, "Calm nights")).toMatchObject([{ reachedWhen: "One quiet week" }]);
    orchard.mock.loseNews = false;
    await reads(page, TO_LEAD, () => orchard.mock.changed([], ["prj-orchard"]));
    await expect(unknown).toBeVisible();
    await expect(page.getByLabel("Reached when")).toHaveValue("One quiet month");
  });
});
