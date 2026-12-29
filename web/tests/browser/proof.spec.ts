// Guards tap, leaves: a worker's page runs only after a tap, in a closed frame
import type { Page } from "@playwright/test";
import { everyWay } from "../../mock/proof.ts";
import { audit, dock, expect, made, test, type Orchard } from "./orchard.ts";

const card = (page: Page) => page.getByRole("region", { name: "Result of Build" });
const part = (page: Page) => card(page).getByRole("region", { name: "What the worker shows" });
const one = (page: Page, claim: string) => part(page).getByRole("listitem").filter({ has: page.getByText(claim, { exact: true }) });
const large = (page: Page) => page.getByRole("dialog");
const PAIR = "The refusal stands in the list of saves";

/** Everything that a worker can show, on the commit of the result. */
async function all({ mock, open }: Orchard, page: Page): Promise<void> {
  const [phase] = mock.phase("t-late-build");
  phase.evidence = everyWay(phase.result!.commit);
  await open("tasks/t-late");
  await part(page).getByRole("button", { name: "Show 3 more" }).click();
}

const widths = (page: Page) => part(page).locator("img").evaluateAll((all) => all.map((one) => (one as HTMLImageElement).naturalWidth));

test("the first thing in a result is what the worker shows, apart from the checks", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  await expect(card(page).getByRole("heading")).toHaveText(["Result of Build", "What the worker shows", "Try it yourself"]);
  await expect(part(page).getByRole("listitem")).toHaveCount(2);
  await expect.poll(() => widths(page)).toEqual([1120, 1120]);
  await expect(part(page).getByRole("img", { name: "Before, Now by Late by" })).toBeVisible();
  await expect(part(page).getByText("Late by", { exact: true })).toBeVisible();
  // Only words, so they stand where they stood: with the output of the checks.
  await expect(part(page)).not.toContainText("A late save changes nothing.");
  await audit(page);
  const top = async (what: ReturnType<Page["getByRole"]>) => (await what.boundingBox())!.y;
  const [shows, says, changes] = [await top(part(page)), await top(card(page).getByRole("group", { name: "What the worker says it made" })), await top(card(page).getByRole("link", { name: /^Changes/ }))];
  expect(says).toBeLessThan(shows);
  expect(shows, "before anything technical").toBeLessThan(changes);
  await expect(dock(page).getByRole("button", { name: "Ask for changes" }), "the decision is on the screen with it").toBeInViewport();
  await card(page).getByRole("link", { name: /^Checks/ }).click();
  await expect(page.getByText("Shown in: .orchard-proof/saves-before.webp and .orchard-proof/saves-now.webp")).toBeVisible();
});

test("nothing moves while pictures are on their way, and one that does not come can be asked for again", async ({ page, orchard }) => {
  let go = () => {};
  const held = new Promise<void>((done) => { go = done; });
  await page.route("**/api/evidence/*", async (route) => { await held; await route.continue(); });
  await orchard.open("tasks/t-late");
  const below = card(page).getByRole("link", { name: /^Changes/ });
  await expect(below).toBeVisible();
  // Until it is connected, "Try it" says so in a line of its own.
  await expect(card(page)).not.toContainText("Off until Orchard answers again");
  const before = await below.boundingBox();
  go();
  await expect.poll(() => widths(page)).toEqual([1120, 1120]);
  expect(await below.boundingBox()).toEqual(before);

  await page.unrouteAll();
  await page.route("**/api/evidence/3", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "failed", message: "No." }) }));
  await page.route("**/api/evidence/1", (route) => route.fulfill({ contentType: "image/webp", body: "no picture" }));
  await page.reload();
  await expect(part(page)).toContainText("Your browser cannot show this picture.");
  await expect(part(page)).toContainText("This could not be loaded.");
  await page.unrouteAll();
  await part(page).getByRole("button", { name: "Try again" }).click();
  await expect(part(page).getByRole("img", { name: "Before, Now by Late by" })).toBeVisible();
});

test("the pictures are still there after a look at the changes, and every card is as wide as before", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  await expect.poll(() => widths(page)).toEqual([1120, 1120]);
  const cards = () => part(page).getByRole("listitem").evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().width)));
  const before = await cards();
  expect(before.length).toBeGreaterThan(1);
  for (let n = 0; n < 2; n++) {
    await card(page).getByRole("link", { name: /^Changes/ }).click();
    await expect(page.getByText("crates/store/src/saves.rs").first()).toBeVisible();
    await page.goBack();
    await expect(part(page).getByRole("button", { name: `See it large: ${PAIR}` })).toBeVisible();
    await expect.poll(() => widths(page)).toEqual([1120, 1120]);
    await expect.poll(cards).toEqual(before);
    await expect(part(page)).not.toContainText(/cannot show|could not be loaded/);
  }
});

test("a picture opens large, the arrow keys go on to the next one, and a slider shows how it was", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  const opens = part(page).getByRole("button", { name: `See it large: ${PAIR}` });
  await opens.click();
  await expect(large(page)).toHaveAccessibleName(PAIR);
  await expect(large(page).getByRole("img", { name: PAIR })).toBeVisible();
  await expect(large(page)).toContainText("For: Given a stopped worker, when its save arrives late");
  await audit(page);
  const slider = large(page).getByRole("slider");
  await expect(slider).toHaveValue("50");
  const box = (await slider.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);
  await expect.poll(async () => Number(await slider.inputValue())).toBeLessThan(25);
  // In the slider the arrows are its own.
  const was = Number(await slider.inputValue());
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveValue(String(was + 1));
  await page.keyboard.press("Escape");
  await expect(large(page)).toHaveCount(0);
  await expect(opens).toBeFocused();

  await opens.click();
  await expect(large(page)).toContainText("1 of 2");
  await page.keyboard.press("ArrowLeft");
  await expect(large(page)).toContainText("1 of 2");
  await page.keyboard.press("ArrowRight");
  await expect(large(page)).toHaveAccessibleName("How long a late save holds up the next one, in milliseconds");
  await expect(large(page)).toContainText("About 30 ms, however late it is.");
  // The numbers of a chart stand below it.
  await expect(large(page).getByRole("row", { name: "10 s 380 30" })).toBeVisible();
  await audit(page);
  await large(page).getByRole("button", { name: "As it is in the file" }).click();
  await expect(large(page).locator("pre")).toContainText("Late by,Before,Now");
  await large(page).getByRole("button", { name: "The one before" }).click();
  await expect(large(page)).toContainText("1 of 2");
});

test("what the pointer is on is said in numbers", async ({ page, orchard }) => {
  await all(orchard, page);
  const chart = one(page, "How long a save takes, in milliseconds");
  const drawn = chart.getByRole("img");
  await drawn.hover({ position: { x: (await drawn.boundingBox())!.width - 6, y: 40 } });
  await expect(chart).toContainText("Before61.5");
  await expect(chart).toContainText("Now3.1");
  await expect(chart).toContainText("Saves 10000");
});

test("text, tables and data stand there as such, and nothing in them is a link", async ({ page, orchard }) => {
  await all(orchard, page);
  await expect(one(page, "Everything that was tried").getByRole("heading", { name: "What was tried" })).toBeVisible();
  await expect(one(page, "Each case and the word of its refusal").getByText("After a restart", { exact: true })).toBeVisible();
  await expect(part(page).getByRole("link")).toHaveCount(0);
  await expect.poll(() => one(page, "A late save on its way").locator("video").evaluate((video: HTMLVideoElement) => video.videoWidth)).toBe(320);
  await audit(page);
});

test("a page runs only after a tap, and only in a closed frame", async ({ page, orchard }) => {
  const frames: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/panels/")) frames.push(request.url()); });
  await all(orchard, page);
  await expect(page.locator("iframe")).toHaveCount(0);
  await one(page, "How long a save takes, in milliseconds").getByRole("button", { name: /^See it large/ }).click();
  // Keys before that go to the page below.
  await expect(large(page).getByRole("heading")).toBeFocused();
  for (let n = 0; n < 3; n++) await page.keyboard.press("ArrowRight");
  await expect(large(page)).toHaveAccessibleName("The whole report as a page");
  await expect(page.locator("iframe"), "to go past it is no tap").toHaveCount(0);
  expect(frames).toEqual([]);
  await large(page).getByRole("button", { name: "Open the page" }).click();
  const frame = page.locator("iframe");
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  await expect(frame).toHaveAttribute("src", /^\/panels\//);
  await expect(frame).toHaveAttribute("allow", "");
  await expect(page.frameLocator("iframe").getByText("Drawn by the page")).toBeVisible();
  await audit(page);
  await page.keyboard.press("Escape");
});

test("an arrow key counts as soon as the opened view is on the screen, also before it has the focus", async ({ page, orchard }) => {
  await all(orchard, page);
  const opens = one(page, "How long a save takes, in milliseconds").getByRole("button", { name: /^See it large/ });
  // The focus comes with the next frame that is drawn, and a busy computer draws it late. Here it does not come until then.
  await page.evaluate(() => {
    const draws = window.requestAnimationFrame;
    const late: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (then) => late.push(then);
    Object.assign(window, { drawn: () => { window.requestAnimationFrame = draws; late.forEach((then) => draws(then)); } });
  });
  await opens.click();
  await expect(large(page)).toBeVisible();
  expect(await large(page).evaluate((view) => view.contains(document.activeElement)), "the focus is not there yet").toBe(false);
  for (let n = 0; n < 3; n++) await page.keyboard.press("ArrowRight");
  await expect(large(page)).toHaveAccessibleName("The whole report as a page");
  await page.evaluate(() => (window as unknown as { drawn: () => void }).drawn());
  await expect(large(page).getByRole("heading", { name: "The whole report as a page" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(large(page)).not.toHaveAccessibleName("The whole report as a page");
});

test("whatever a worker writes into it stays text", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-late-build");
  const nasty = "<img src=x onerror=\"document.title='ran'\">\u202E[link](https://evil.example/)";
  phase.evidence = everyWay(phase.result!.commit).map((one) => ({ ...one, claim: `${nasty} ${one.claim}`, observed: nasty, method: nasty, point: nasty }));
  const files: Record<string, string> = {
    3: `${nasty.replaceAll('"', "")},Before,Now\n${nasty.replaceAll('"', "")},1,2\n`, 4: "Saves,Before,Now\n", 5: `# ${nasty}\n\n<script>document.title='ran'</script>`, 6: JSON.stringify({ [nasty]: nasty, __proto__: 1 }),
  };
  await page.route(/\/api\/evidence\/[3-6]$/, (route) => route.fulfill({ contentType: "text/plain; charset=utf-8", body: files[route.request().url().at(-1)!]! }));
  await orchard.open("tasks/t-late");
  await part(page).getByRole("button", { name: "Show 3 more" }).click();
  await expect(part(page)).toContainText("The chart does not fit its table.");
  await expect(part(page)).toContainText("<script>document.title='ran'</script>");
  await expect(part(page).locator("img")).toHaveCount(2);
  await expect(part(page).getByRole("link")).toHaveCount(0);
  await expect(part(page)).toContainText("[U+202E]");
  for (let n = 0; n < 7; n++) {
    await part(page).getByRole("listitem").nth(n).getByRole("button").first().click();
    await expect(large(page)).toContainText(`${n + 1} of 7`);
    await expect(large(page).getByRole("link")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(large(page)).toHaveCount(0);
  }
  await expect(page).not.toHaveTitle("ran");
  await audit(page);
});

test("the proof of a result that was sent back makes room for how the phase goes on", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  await expect(part(page)).toBeVisible();
  await dock(page).getByRole("button", { name: "Ask for changes" }).click();
  await dock(page).getByLabel("What should change?").fill("Use the new wording.");
  await dock(page).getByRole("button", { name: "Ask for changes" }).click();
  await expect(page.getByRole("region", { name: "Continue Build" })).toBeInViewport();
  await expect(part(page)).toHaveCount(0);
  await made(page, "Build");
  await card(page).getByText("What the worker showed").click();
  await expect(part(page).getByRole("listitem")).toHaveCount(2);
  await audit(page);
});

test("what cannot be drawn takes only its own place, and the decision stays", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-late-build");
  const [pair, table, , data] = everyWay(phase.result!.commit);
  // The Host never sends such a chart. It stands for any fault of ours while something is drawn.
  phase.evidence = [{ ...table!, chart: { kind: "bar", x: "Saves", y: null as unknown as string[] } }, pair!, data!];
  await orchard.open("tasks/t-late");
  await expect(part(page)).toContainText("Orchard cannot show this.");
  await expect.poll(() => widths(page)).toEqual([1120, 1120]);
  await expect(dock(page).getByRole("button", { name: "Ask for changes" })).toBeVisible();
});

test("a table of many rows and data of another form are shown at once", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-late-build");
  const all = everyWay(phase.result!.commit);
  const table = all.find((one) => one.file?.sort === "table")!, data = all.find((one) => one.file?.sort === "data")!;
  phase.evidence = [{ ...table, chart: { kind: "bar", x: "a", y: ["b"] } }, data];
  const deep = `${"[".repeat(120)}${"1,".repeat(50_000)}1${"]".repeat(120)}`;
  const files: Record<number, string> = { [table.file!.id]: `a,b\n${"1,1\n".repeat(200_000)}`, [data.file!.id]: deep };
  await page.route(/\/api\/evidence\/\d+$/, (route) => route.fulfill({ contentType: "text/plain; charset=utf-8", body: files[Number(route.request().url().split("/").at(-1))]! }));
  await orchard.open("tasks/t-late");
  const chart = part(page).getByRole("img", { name: "b by a" });
  await expect(chart).toBeVisible();
  // One bar for each row would be 19 million letters, which take a browser seconds.
  expect((await chart.locator("path").getAttribute("d"))!.length).toBeLessThan(1_000_000);
  await expect(part(page).locator("pre")).toContainText("[[[[1,1,1");
});

test("only what was shown of this very commit counts, and something new has to be read first", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-late-build");
  phase.checks = phase.checks.map((check) => ({ ...check, state: "pass" }));
  const [pair, table] = everyWay(phase.result!.commit);
  const other = { ...table!, commit: "77d0e1b4c9aa", current: false };
  phase.evidence = [pair!, other];
  await orchard.open("tasks/t-late?phase=t-late-build");
  await expect(part(page).getByRole("listitem")).toHaveCount(1);
  const accept = dock(page).getByRole("button", { name: "Accept", exact: true });
  await expect(accept).toHaveAttribute("aria-disabled", "false");
  phase.evidence = [{ ...pair!, file: { ...pair!.file!, id: 2 } }, other];
  mock.changed(["t-late"], []);
  await expect(dock(page)).toContainText("the worker’s claims");
  await expect(accept).toHaveAttribute("aria-disabled", "true");
  // What it was accepted by stays, also once a newer commit is there.
  const earlier = { ...table!, claim: "Shown for the result before", current: false, resultId: "r-before" };
  phase.evidence = [{ ...pair!, current: false, resultId: phase.result!.id }, other, earlier];
  phase.result!.decision = { kind: "accepted", by: "Drew", at: "2026-12-21T09:00:00Z" };
  phase.status = "done";
  mock.changed(["t-late"], []);
  await expect(card(page)).toContainText("Accepted");
  await expect(part(page).getByRole("listitem")).toHaveCount(1);
});
