// Guards tap, rights: a flag is deleted, kept or taken out only by a tap on what was on screen
import type { Locator, Page } from "@playwright/test";
import type { FlagEnd } from "../../src/api/types.ts";
import { audit, dock, expect, part, test } from "./orchard.ts";

const card = (page: Page, name: string): Locator => part(page, "Rollout").getByRole("region", { name });
const TASK = "t-index";

const ready: Partial<FlagEnd> = {
  outOfCode: "over", deleted: "now", asks: true, can: ["delete", "keep"], now: "No code that runs asks for the flag any more. Delete it?", names: [],
  reads: "Unknown. Its source does not say whether somebody still reads it.",
  places: [{ artifactId: "art-live", title: "production", is: "runs", says: "It has this change." }, { artifactId: "art-stage", title: "staging", is: "runs", says: "It has this change." }],
  delete: { title: "Delete the flag", changes: "The flag is taken out of its file.", protects: "Every other flag stays as it is.", risk: "Code that still asks for it gets its own default." },
};
const asksOut: Partial<FlagEnd> = { outOfCode: "now", asks: true, can: ["take_out", "keep"], now: "Shall an agent take the flag out of the code?", tells: "Take the flag “who-pays” out of the code." };

test("a folded flag still asks about opening it before its end begins", async ({ page, orchard }) => {
  const task = orchard.mock.task(TASK);
  const [one] = orchard.mock.ends(task, { "who-pays": { now: "It begins once everyone has the flag." } });
  const now = "Shall it go to 50%?";
  Object.assign(one!, { state: "asks", share: "10%", now });
  await orchard.open(`tasks/${TASK}`);
  const flag = card(page, "who-pays");
  await expect(page.getByRole("group", { name: "Flag who-pays" })).toContainText(now);
  await flag.getByRole("button", { name: "Fold who-pays" }).click();
  await expect(flag).toContainText(now);
  await expect(flag).not.toContainText("It begins once everyone has the flag.");
});

test("a delete names the source of this flag even when another has the same key", async ({ page, orchard }) => {
  orchard.mock.artifacts.fill();
  const task = orchard.mock.task("t-pays");
  const flag = orchard.mock.artifacts.get("art-flag");
  flag.theirs = "/projects/cafe/shop-service/production/config/flags.json#who-pays";
  const [one, other] = orchard.mock.ends(task, { "who-pays": ready, "second": ready });
  one!.artifactId = flag.id;
  other!.flag = one!.flag;
  await orchard.open("tasks/t-pays");
  const picked = card(page, "who-pays").first();
  const heading = picked.getByRole("heading", { name: /who-pays/ });
  await expect(heading).toContainText(flag.theirs);
  const box = await heading.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(125);
  expect(box!.height).toBeLessThan(140);
  expect(await picked.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(picked.getByText(/No file/)).toContainText(flag.theirs);
  await picked.getByRole("button", { name: "Delete the flag…" }).click();
  await expect(page.getByRole("group", { name: "Delete who-pays" })).toContainText(flag.theirs);
});

test("one card has the whole life of a flag on one bar, and needs nobody while its days go by", async ({ page, orchard }) => {
  orchard.mock.ends(orchard.mock.task(TASK), { "who-pays": { until: new Date(Date.now() + 864e5).toISOString() } });
  await orchard.open(`tasks/${TASK}`);
  const flag = card(page, "who-pays");
  await expect(flag.getByRole("list", { name: "Steps of who-pays" }).getByRole("listitem")).toContainText(["10%", "50%", "100%", "Out of the code", "Delete the flag"]);
  await expect(flag).toContainText("The schedule leaves it there for 14 days.");
  await expect(flag.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Flag who-pays" })).toHaveCount(0);
  await audit(page);
});

test("of several flags only the one that needs somebody is open, and what the owner opened stays so", async ({ page, orchard }) => {
  const task = orchard.mock.task(TASK);
  const taken = "The change without the flag ran at “production”, and somebody took it back there.";
  orchard.mock.ends(task, { "who-pays": {}, "held-places": asksOut, "new-menu": { wrong: true, now: taken, places: [{ artifactId: "art-live", title: "production", is: "taken_back", says: "It runs an older one." }] } });
  await orchard.open(`tasks/${TASK}`);
  const [calm, asks, wrong] = [card(page, "who-pays"), card(page, "held-places"), card(page, "new-menu")];
  await expect(calm.getByRole("button", { name: "Open who-pays" })).toHaveAttribute("aria-expanded", "false");
  await expect(calm).toContainText("The schedule leaves it there for 14 days.");
  await expect(calm.getByRole("list")).toHaveCount(0);
  await expect(asks.getByRole("button", { name: "Take it out of the code" })).toBeVisible();
  await expect(wrong.getByRole("list", { name: "Where the change without the flag runs" })).toContainText("Taken back");
  await audit(page);
  await calm.getByRole("button", { name: "Open who-pays" }).click();
  await wrong.getByRole("button", { name: "Fold new-menu" }).click();
  await expect(calm.getByRole("list", { name: "Steps of who-pays" })).toBeVisible();
  // It goes on by itself, and nothing folds or opens under the owner's hand.
  Object.assign(task.rollouts[2]!.end!, { now: "Nobody can read the flag now.", wrong: true });
  orchard.mock.changed([TASK]);
  await expect(wrong).toContainText("Nobody can read the flag now.");
  await expect(wrong.getByRole("list")).toHaveCount(0);
  await page.reload();
  await expect(calm.getByRole("list", { name: "Steps of who-pays" })).toBeVisible();
  await expect(wrong.getByRole("button", { name: "Open new-menu" })).toBeVisible();
});

test("the tap that takes a flag out says what the agent is told, and belongs to what was on screen", async ({ page, orchard }) => {
  const task = orchard.mock.task(TASK);
  orchard.mock.ends(task, { "who-pays": asksOut });
  await orchard.open(`tasks/${TASK}`);
  const flag = card(page, "who-pays");
  await expect(page.getByRole("group", { name: "Flag who-pays" })).toContainText("Shall an agent take the flag out of the code?");
  await flag.getByText("What the agent is told").click();
  await expect(flag).toContainText("Take the flag “who-pays” out of the code.");
  const out = flag.getByRole("button", { name: "Take it out of the code" });
  await expect(out).toBeEnabled();
  task.rollouts[0]!.end!.shown = "e5";
  orchard.mock.changed([TASK]);
  await expect(out).toBeDisabled();
  await flag.getByRole("button", { name: "I read what changed" }).click();
  await out.click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/rollouts/o-who-pays/end", body: { does: "take_out", shown: "e5" } });
  await expect(flag).toContainText("is on its way");
});

test("the owner can confirm where the code runs with the button named on the card", async ({ page, orchard }) => {
  const now = "Link the deployment again, or choose “It runs everywhere” if you have checked every place.";
  orchard.mock.ends(orchard.mock.task(TASK), { "who-pays": { now, asks: true, can: ["is_live", "keep"] } });
  await orchard.open(`tasks/${TASK}`);
  const flag = card(page, "who-pays");
  await expect(flag).toContainText(now);
  await flag.getByRole("button", { name: "It runs everywhere", exact: true }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/rollouts/o-who-pays/end", body: { does: "is_live", shown: "e1" } });
});

test("deleting takes a second tap that says what goes for good, and the page never says more than its source", async ({ page, orchard }) => {
  const task = orchard.mock.task(TASK);
  orchard.mock.ends(task, { "who-pays": ready });
  await orchard.open(`tasks/${TASK}`);
  const flag = card(page, "who-pays");
  await expect(flag).toContainText("Is it still read? Unknown.");
  await expect(flag.getByRole("list", { name: "Where the change without the flag runs" }).getByRole("listitem")).toContainText(["production", "staging"]);
  await flag.getByRole("button", { name: "Delete the flag…" }).click();
  const question = flag.getByRole("group", { name: "Delete who-pays" });
  await expect(question).toBeFocused();
  await expect(question).toContainText("Every other flag stays as it is.");
  expect(orchard.sent().filter(({ path }) => path.endsWith("/end"))).toEqual([]);
  await audit(page);
  // A new place is another question, so the second tap is gone with the first.
  task.rollouts[0]!.end!.shown = "e7";
  orchard.mock.changed([TASK]);
  await expect(question).toHaveCount(0);
  await flag.getByRole("button", { name: "I read what changed" }).click();
  orchard.mock.deleting = "refused";
  await flag.getByRole("button", { name: "Delete the flag…" }).click();
  await flag.getByRole("button", { name: "Delete it for good" }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/rollouts/o-who-pays/end", body: { does: "delete", shown: "e7" } });
  await expect(flag).toContainText("The last try did not delete it.");
  await expect(flag).toContainText("Last answer: “Its file is read-only.”");
  // The card says something else now, so it is read before the next tap.
  await flag.getByRole("button", { name: "I read what changed" }).click();
  orchard.mock.deleting = "did";
  await flag.getByRole("button", { name: "Delete the flag…" }).click();
  await flag.getByRole("button", { name: "Delete it for good" }).click();
  await expect(flag).toContainText("The flag is gone, and no code asks for it any more.");
  await expect(flag.getByRole("button", { name: /Delete|Keep/ })).toHaveCount(0);
});

test("what the Host refuses because it changed stands at the card, and nothing counts as done", async ({ page, orchard }) => {
  const task = orchard.mock.task(TASK);
  orchard.mock.ends(task, { "who-pays": ready });
  await orchard.open(`tasks/${TASK}`);
  const flag = card(page, "who-pays");
  await flag.getByRole("button", { name: "Delete the flag…" }).click();
  // The page has not heard of it yet.
  task.rollouts[0]!.end!.shown = "e9";
  await flag.getByRole("button", { name: "Delete it for good" }).click();
  await expect(flag.getByRole("alert")).toContainText("This has changed since the page showed it.");
  await expect(flag).not.toContainText("The flag is gone");
});

test("the owner keeps a flag with a reason, and their words outlive a look elsewhere", async ({ page, orchard }) => {
  orchard.mock.ends(orchard.mock.task(TASK), { "who-pays": {} });
  await orchard.open(`tasks/${TASK}`);
  const flag = card(page, "who-pays");
  await flag.getByRole("button", { name: "Keep the flag…" }).click();
  const why = flag.getByRole("textbox", { name: "Why does the flag stay?" });
  await expect(why).toBeFocused();
  await expect(flag.getByRole("button", { name: "Keep the flag" })).toBeDisabled();
  await why.fill("Support turns it off when the bank is down.");
  await audit(page);
  await orchard.open("tasks/t-guide");
  await orchard.open(`tasks/${TASK}`);
  await flag.getByRole("button", { name: "Keep the flag…" }).click();
  await expect(why).toHaveValue("Support turns it off when the bank is down.");
  await flag.getByRole("button", { name: "Keep the flag" }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ body: { does: "keep", why: "Support turns it off when the bank is down.", shown: "k1" } });
  await expect(flag).toContainText("keeps this flag.");
  await expect(flag.getByRole("list", { name: "Steps of who-pays" })).not.toContainText("Delete the flag");
});

test("a flag that Orchard only watched has no way to delete it here", async ({ page, orchard }) => {
  const { delete: _, ...rest } = ready;
  orchard.mock.ends(orchard.mock.task(TASK), { "who-pays": { ...rest, can: ["keep"], now: "No code that runs asks for the flag any more. Orchard did not open this flag, so it does not delete it. Delete it at its source." } });
  await orchard.open(`tasks/${TASK}`);
  await expect(card(page, "who-pays")).toContainText("Delete it at its source.");
  await expect(card(page, "who-pays").getByRole("button", { name: /Delete/ })).toHaveCount(0);
});

test("the change that takes a flag out says before the yes that going back takes a new one", async ({ page, orchard }) => {
  const task = orchard.mock.task("t-late");
  const says = "This takes the flag “who-pays” out of the code. From then on the flag turns nothing off any more, and going back takes a new change.";
  task.takesOut = [says];
  await orchard.open("tasks/t-late");
  await expect(page.getByRole("main").getByText(says)).toBeVisible();
  await expect(dock(page).getByRole("button", { name: /^Accept/ })).toBeVisible();
});

test("keeping a flag ignores deployment answers but asks again each time its uses change", async ({ page, orchard }) => {
  const task = orchard.mock.task(TASK);
  orchard.mock.ends(task, { "who-pays": { ...ready, keepShown: "k1" } });
  await orchard.open(`tasks/${TASK}`);
  const flag = card(page, "who-pays");
  await flag.getByRole("button", { name: "Keep the flag…" }).click();
  const why = flag.getByRole("textbox", { name: "Why does the flag stay?" });
  const reason = "Support needs a way to turn it off.";
  await why.fill(reason);
  const keep = flag.getByRole("button", { name: "Keep the flag", exact: true });
  const end = task.rollouts[0]!.end!;
  end.shown = "e2";
  end.places[0]!.is = "taken_back";
  orchard.mock.changed([TASK]);
  await expect(flag).toContainText("Taken back");
  await expect(keep).toBeEnabled();
  for (const n of [1, 2]) {
    end.names = ["src/pay.ts", "src/bank.ts"].slice(0, n);
    end.shown = `e${n + 2}`;
    end.keepShown = `k${n + 1}`;
    orchard.mock.changed([TASK]);
    await expect(keep).toBeDisabled();
    await expect(flag).toContainText("which files name the flag");
    await expect(why).toHaveValue(reason);
    await flag.getByRole("button", { name: "I read what changed" }).click();
    await expect(keep).toBeEnabled();
  }
  expect(orchard.sent().filter(({ path }) => path.endsWith("/end"))).toEqual([]);
  await keep.click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ body: { does: "keep", why: reason, shown: "k3" } });
  await expect(flag).toContainText("keeps this flag.");
});
