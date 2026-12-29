// Guards data: the words of a tap that did not arrive are the owner's again, and nothing that stands there is lost
import type { Page } from "@playwright/test";
import { expect, takes, test } from "./orchard.ts";

// The browser keeps one text for each prompt. Another window can write there what the owner began in it since.

const FIELDS = { "a new task": ["new", "What should be done?"], "a new initiative": ["new-initiative", "What do you want to reach?"] } as const;
const unknown = (page: Page) => page.getByText("It is not known whether this arrived.");
const send = (page: Page) => page.getByRole("button", { name: "Send", exact: true });
const POSTS = /\/lead\/messages$|\/beginnings$/;
/** Every tap ends like this, and what is read does not. */
const ends = (page: Page, how: "lost" | "refused") => page.route(POSTS, (route) => (route.request().method() !== "POST" ? route.fallback()
  : how === "lost" ? route.abort() : route.fulfill({ status: 409, json: { error: "outdated", message: "Something changed." } })));

/** Only a tap with an ID can go out again. Of a new task to a Lead that is there the conversation says whether it arrived, so its words come back by themselves. */
const WAYS = [["the owner changes it", "Change it"], ["Orchard refuses it", "Send"]] as const;
const BY_ITSELF = [["it did not arrive", undefined]] as const;
for (const [what, [at, label]] of Object.entries(FIELDS)) for (const to of ["the Lead", "a new Lead", "a Lead that is gone since"] as const) for (const [how, by] of what === "a new task" && to !== "a new Lead" ? BY_ITSELF : WAYS) {
  test(`the words for ${what} to ${to} are there again if ${how}, beside those of another window`, async ({ page, orchard }) => {
    const { mock } = orchard;
    if (to === "a new Lead") { delete mock.project("prj-pack").lead; mock.world.leadTalk.delete("prj-pack"); }
    await orchard.open(`projects/prj-pack/${at}`);
    const field = page.getByLabel(label);
    const other = await page.context().newPage();
    await other.goto(`${orchard.url}#/projects/prj-pack/${at}`);
    await expect(other.getByLabel(label)).toBeEnabled();
    await field.fill("Calm nights");
    if (to === "a new Lead") await takes(page, /^Codex/);
    await ends(page, "lost");
    await send(page).click();
    await expect(unknown(page)).toBeVisible();
    await other.getByLabel(label).fill("Fewer bells");
    await other.close();
    if (to === "a Lead that is gone since") delete mock.project("prj-pack").lead;
    await page.unroute(POSTS);
    await ends(page, "refused");
    await page.reload();
    if (by) {
      await expect(unknown(page)).toBeVisible();
      await expect(field).toHaveValue("Calm nights");
      await page.getByRole("button", { name: by, exact: true }).click();
    }
    await expect(field).toHaveValue("Fewer bells\n\nCalm nights");
    await expect(field).toBeEnabled();
    await expect(unknown(page)).toHaveCount(0);
    await page.reload();
    await expect(field).toHaveValue("Fewer bells\n\nCalm nights");
  });
}

test("the words of a lost tap are there once if no other window wrote anything", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/new-initiative");
  const field = page.getByLabel(FIELDS["a new initiative"][1]);
  await field.fill("Calm nights ");
  await ends(page, "lost");
  await send(page).click();
  await expect(unknown(page)).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Change it" }).click();
  await expect(field).toBeEnabled();
  await expect(field).toHaveValue("Calm nights ");
});

for (const [what, [at, label]] of Object.entries(FIELDS)) test(`the owner can change a lost tap for ${what} also while the thread of the Lead cannot be read`, async ({ page, orchard }) => {
  await orchard.open(`projects/prj-pack/${at}`);
  const field = page.getByLabel(label);
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/projects/prj-pack/${at}`);
  await expect(other.getByLabel(label)).toBeEnabled();
  await field.fill("Calm nights");
  await ends(page, "lost");
  await send(page).click();
  await expect(unknown(page)).toBeVisible();
  await other.getByLabel(label).fill("Fewer bells");
  await other.close();
  await page.route("**/api/projects/prj-pack/lead/messages", (route) => route.fulfill({ status: 403, json: { error: "forbidden", message: "Not for this session." } }));
  await page.reload();
  await expect(page.getByText("Not for this session.")).toBeVisible();
  await expect(unknown(page)).toBeVisible();
  await page.getByRole("button", { name: "Change it" }).click();
  await expect(field).toBeEnabled();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Fewer bells\n\nCalm nights");
  await expect(unknown(page)).toHaveCount(0);
});

for (const [how, gone] of [["the owner changes it", false], ["the page itself lets go of it, because the Lead is gone", true]] as const) test(`the words are beside those of another window also in a page that was not loaded again, if ${how}`, async ({ page, orchard }) => {
  const { mock } = orchard;
  const [at, label] = FIELDS[gone ? "a new task" : "a new initiative"];
  await orchard.open(`projects/prj-pack/${at}`);
  const field = page.getByLabel(label);
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/projects/prj-pack/${at}`);
  await expect(other.getByLabel(label)).toBeEnabled();
  await field.fill("Calm nights");
  await ends(page, "lost");
  await send(page).click();
  await expect(unknown(page)).toBeVisible();
  await other.getByLabel(label).fill("Fewer bells");
  await other.close();
  if (gone) {
    delete mock.project("prj-pack").lead;
    mock.changed([], ["prj-pack"]);
  } else await page.getByRole("button", { name: "Change it" }).click();
  await expect(field).toHaveValue("Fewer bells\n\nCalm nights");
  await expect(field).toBeEnabled();
  await page.reload();
  await expect(field).toHaveValue("Fewer bells\n\nCalm nights");
});

for (const again of [false, true]) test(`the name and the rest of an initiative come back with its words${again ? ", also after a reload" : ""}, but not a name that was a guess`, async ({ page, orchard }) => {
  const [at, label] = FIELDS["a new initiative"];
  const name = page.getByLabel("Name of the initiative");
  await orchard.open(`projects/prj-pack/${at}`);
  const field = page.getByLabel(label);
  const lost = async (words: string, more: () => Promise<void>) => {
    await field.fill(words);
    await more();
    const other = await page.context().newPage();
    await other.goto(`${orchard.url}#/projects/prj-pack/${at}`);
    await expect(other.getByLabel(label)).toBeEnabled();
    await ends(page, "lost");
    await send(page).click();
    await expect(unknown(page)).toBeVisible();
    // It takes the place of all that stood there. A field that was emptied again leaves an empty text.
    await other.evaluate((key) => { const place = Object.keys(localStorage).find((one) => one.endsWith(key))!; const kept = JSON.parse(localStorage.getItem(place)!); localStorage.setItem(place, JSON.stringify({ ...kept, value: { goal: "Fewer bells", reachedWhen: "" } })); }, " new initiative");
    await other.close();
    if (again) await page.reload();
    await page.getByRole("button", { name: "Change it" }).click();
    await expect(field).toHaveValue(`Fewer bells\n\n${words}`);
  };
  await lost("Calm nights", async () => {
    await name.fill("Rest for all");
    await page.getByText("More, if you like").click();
    await page.getByLabel("Reached when").fill("A month without a call.");
  });
  await expect(name).toHaveValue("Rest for all");
  await expect(page.getByLabel("Reached when")).toHaveValue("A month without a call.");
  await name.fill("");
  await name.blur();
  // The second one names nothing, so Orchard called it "New initiative".
  for (const words of ["Quiet mornings", "Yes, do it"]) {
    await lost(words, async () => {});
    await expect(name).toHaveValue("Fewer bells");
  }
});

test("what another window wrote about the initiative is in sight before it goes along with words that came back", async ({ page, orchard }) => {
  const [at, label] = FIELDS["a new initiative"];
  const reached = page.getByLabel("Reached when");
  await orchard.open(`projects/prj-pack/${at}`);
  await page.getByLabel(label).fill("Calm nights");
  await page.getByText("More, if you like").click();
  await reached.fill("A month without a call.");
  await page.getByText("More, if you like").click();
  await expect(reached).toHaveCount(0);
  await ends(page, "lost");
  await send(page).click();
  await expect(unknown(page)).toBeVisible();
  await page.evaluate((key) => { const place = Object.keys(localStorage).find((one) => one.endsWith(key))!; const kept = JSON.parse(localStorage.getItem(place)!); localStorage.setItem(place, JSON.stringify({ ...kept, value: { goal: "Fewer bells", reachedWhen: "Nobody hears a bell." } })); }, " new initiative");
  await expect(reached).toHaveCount(0);
  await page.getByRole("button", { name: "Change it" }).click();
  await expect(page.getByLabel(label)).toHaveValue("Fewer bells\n\nCalm nights");
  await expect(reached).toHaveValue("Nobody hears a bell.");
});

test("a tap on its way cannot be changed yet, also if the thread of the Lead cannot be read any more", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [at, label] = FIELDS["a new initiative"];
  await orchard.open(`projects/prj-pack/${at}`);
  const field = page.getByLabel(label);
  await field.fill("Calm nights");
  let answers = () => {};
  const until = new Promise<void>((done) => { answers = done; });
  await page.route("**/api/projects/prj-pack/lead/messages", async (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ status: 403, json: { error: "forbidden", message: "Not for this session." } });
    await until;
    await route.fulfill({ status: 409, json: { error: "outdated", message: "Something changed." } });
  });
  await send(page).click();
  mock.changed([], ["prj-pack"]);
  await expect(page.getByText("Not for this session.")).toBeVisible();
  await expect(field).toBeDisabled();
  await expect(unknown(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change it" })).toHaveCount(0);
  answers();
  await expect(field).toBeEnabled();
  await expect(field).toHaveValue("Calm nights");
});

test("a word that is only a piece of another one is no word that stands there already", async ({ page, orchard }) => {
  const [at, label] = FIELDS["a new initiative"];
  await orchard.open(`projects/prj-pack/${at}`);
  const field = page.getByLabel(label);
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/projects/prj-pack/${at}`);
  await expect(other.getByLabel(label)).toBeEnabled();
  for (const [words, there, both] of [["Rest", "Restart the server at night", "Restart the server at night\n\nRest"], ["Rest", "Rest for all", "Rest for all"]] as const) {
    await field.fill(words);
    await ends(page, "lost");
    await send(page).click();
    await expect(unknown(page)).toBeVisible();
    await other.getByLabel(label).fill(there);
    await page.getByRole("button", { name: "Change it" }).click();
    await expect(field).toHaveValue(both);
  }
});
