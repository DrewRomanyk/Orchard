// Guards tap, rights, data: one tap accepts the list that was read, once
import type { Locator, Page } from "@playwright/test";
import { audit, expect, needsYou, sidebar, test, type Orchard, takes, chosen, picker } from "./orchard.ts";

const AT = "projects/prj-orchard/proposal";
const PATH = "/api/projects/prj-orchard/proposals";
const title = (page: Page) => page.getByRole("heading", { level: 1 });
const line = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const decide = (page: Page) => page.getByRole("region", { name: "Your decision" });
/** What is one tap away, in a task or beside the tap. */
const details = async (of: Locator) => { await of.getByText("Details", { exact: true }).click(); };
/** The line with all phases and steps, which opens. */
const way = (of: Locator) => of.locator("summary").filter({ hasText: /^[^:]+: / });
const accept = (page: Page) => decide(page).getByRole("button", { name: "Accept and start when ready" });
/** Its name where the owner wants to be asked before each start. */
const acceptAll = (page: Page) => decide(page).getByRole("button", { name: "Accept all 3", exact: true });
const ways = (page: Page) => decide(page).getByRole("button", { name: "Other ways" });
/** The agent of the project, for the lines where the Lead names none. */
const usual = ({ mock }: Orchard, accountId = "acc-codex", model?: string) => { mock.project("prj-orchard").agent = { accountId, ...(model !== undefined && { asks: { model } }) }; };
const changed = (page: Page) => page.getByRole("group", { name: "What changed" });
const lists = (orchard: Orchard) => orchard.sent().filter(({ path }) => path.startsWith(PATH));

for (const colorScheme of ["light", "dark"] as const) {
  test(`the owner finds the Lead’s list under Needs you, reads all of it and accepts it with one tap, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme });
    const { mock } = orchard;
    usual(orchard);
    await orchard.open();
    await needsYou(page, 8);
    mock.proposes().tasks[2]!.priority = "high";
    await needsYou(page, 9);
    await expect((await sidebar(page)).getByRole("link", { name: /^Home/ })).toContainText("9");
    if (test.info().project.name === "phone") await page.keyboard.press("Escape");
    // While the sidebar still closes, the page does not scroll to its end.
    await expect(page.locator("[role=dialog]")).toHaveCount(0);
    const row = page.getByRole("table", { name: "Needs you" }).getByRole("row").last();
    await expect(row).toContainText("“Write a month as CSV”“Name the kept edits in the export”“Export button”High priority");
    await audit(page);
    await row.getByRole("link", { name: "Lead: 3 new tasks" }).click();
    await expect(title(page)).toHaveText("3 new tasks from the Lead");
    await expect(title(page)).toBeFocused();
    await expect(page.getByRole("group", { name: "The Lead, with Codex" })).toContainText("take a month of work out of Orchard");
    await audit(page);

    // The brief of what the tap approves is open. That of a draft is one tap away.
    const [format, kept, button] = [line(page, "Write a month as CSV"), line(page, "Name the kept edits in the export"), line(page, "Export button")];
    await expect(format).toContainText("A month becomes one CSV file.");
    await expect(chosen(format)).toHaveAccessibleName("Who starts “Write a month as CSV”: Codex chooses the model");
    await expect(format).toContainText("The Lead suggests this");
    await expect((await picker(format)).getByRole("region", { name: "The Lead suggests" }).locator("[data-row]")).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("Escape");
    await expect(chosen(kept)).toHaveAccessibleName("Who starts “Name the kept edits in the export”: Codex chooses the model");
    await expect(button).toContainText("Build waits until “Write a month as CSV” is merged.");
    await expect(button.getByRole("link", { name: "Open task" })).toHaveAttribute("href", "#/tasks/t-late");
    await expect(button).toContainText("High priority");
    await expect(format).not.toContainText("priority");
    await expect(button).not.toContainText("Starts with");
    for (const one of [format, kept, button]) for (const words of ["Pack", "may change files", "Ships behind", "Why:"]) await expect(one).not.toContainText(words);
    await expect(button).not.toContainText("where the button goes on a phone");
    await expect(button).toContainText("Nothing of it starts. Its brief stays a draft, and you approve it later.");
    await button.getByText("All about it", { exact: true }).click();
    await expect(button).toContainText("The draft of its brief");
    await expect(button).toContainText("where the button goes on a phone");

    // What the tap means, in a few words. The rest is one tap away, and the page explains no rules.
    const starts = decide(page).getByRole("group", { name: "Starts with Codex" });
    await expect(starts).toContainText("2 of 3 start by themselves with Codex, which chooses the model");
    await expect(starts).toContainText("Orchard cannot tell who is signed in to Codex, so it runs as whoever that is then.");
    await expect(decide(page)).toContainText("You approve the briefs of “Write a month as CSV” and “Name the kept edits in the export”. “Export button” stays a draft for later.");
    const { checks } = mock.project("prj-orchard");
    for (const words of [checks[0]!.command.join(" "), "the branch", "Changes files", "Can reach", "right after your tap"]) await expect(decide(page)).not.toContainText(words);
    await details(decide(page));
    await expect(decide(page)).toContainText("the branch next");
    await expect(decide(page)).not.toContainText(/Can reach|AccessOnly the folder|No network/);
    for (const { name, command } of checks) await expect(decide(page)).toContainText(`${name}: ${command.join(" ")}`);
    await expect(decide(page).getByRole("listitem").filter({ hasText: "right after" })).toHaveText(["Write a month as CSV", "Name the kept edits in the export"].map((name) => `“${name}”: Build starts right after your tap. Review starts once the phase before is accepted.`));
    await expect(decide(page)).toContainText("Changes files" + "Build of “Write a month as CSV” and Build of “Name the kept edits in the export”");
    for (const one of [format, kept, button]) await details(one);
    await expect(format).toContainText("Build and reviewWaits forNo other task");
    await expect(format).toContainText("Packengineering");
    await way(format).click();
    await expect(format.getByRole("list", { name: "Phases" })).toHaveText(/^BuildBuild may change files, with .*Codex.*Review reads only, changes no files, with .*Codex.*$/);
    await expect(format).not.toContainText("not Orchard’s own");
    await expect(kept.getByRole("link", { name: "Nothing is lost when a worker stops" })).toHaveAttribute("href", "#/initiatives/i-handoff");
    await expect(button).toContainText("Why: “It calls the code that writes the file.”");
    await audit(page);

    const before = mock.world.tasks.length;
    await accept(page).click();
    await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
    await expect(title(page)).toBeFocused();
    expect(lists(orchard)).toMatchObject([{ path: `${PATH}/accept`, body: { proposal: 4, base: "next", flags: [], starts: ["format", "kept"].map((key) => ({ key, accountId: "acc-codex", kind: "codex" })), usual: { agent: { accountId: "acc-codex" } } } }]);
    await expect(page.getByText("You let Build and Review start by themselves with Codex.")).toHaveCount(2);
    expect(mock.world.tasks).toHaveLength(before + 3);
    await expect(page.getByRole("radio")).toHaveCount(0);
    await expect(decide(page)).toHaveCount(0);
    await audit(page);
    await page.getByRole("link", { name: "Write a month as CSV" }).click();
    await expect(title(page)).toHaveText("Write a month as CSV");
    await expect(page.getByRole("region", { name: "Starts by itself" })).toContainText("Codex");
  });
}

test("the owner chooses who starts each task, and nothing starts where they want to be asked", async ({ page, orchard }) => {
  orchard.mock.proposes();
  usual(orchard, "acc-claude");
  await orchard.open(AT);
  const [format, kept] = [line(page, "Write a month as CSV"), line(page, "Name the kept edits in the export")];
  // Neither the Lead nor the owner named an agent for this one, so it is the project's.
  await expect(chosen(kept)).toHaveAccessibleName(/: Claude Code chooses the model$/);
  await expect((await picker(kept)).getByRole("region", { name: "The Lead suggests" })).toHaveCount(0);
  await takes(kept, /Ask me first/);
  await expect(chosen(kept)).toHaveAccessibleName("Who starts “Name the kept edits in the export”: Ask me first");
  // One without a budget can be chosen, and the page says what it waits for.
  await takes(format, /Claude Code/);
  await expect(decide(page)).toContainText("Nothing starts before you decide what Claude Code may spend.");
  await takes(format, /Stand-in/);
  await expect(decide(page).getByRole("group", { name: /^Starts with/ })).toHaveAccessibleName("Starts with Stand-in");
  await takes(format, /Ask me first/);
  await expect(decide(page)).toContainText("Nothing starts. Each task asks you first.");
  // There is nothing left that could start later.
  await expect(ways(page)).toHaveCount(0);
  await acceptAll(page).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(lists(orchard)[0]!.body).toMatchObject({ proposal: 4, starts: [] });
});

test("a budget that goes away is read first, and the list can still be accepted", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.proposes();
  usual(orchard);
  await orchard.open(AT);
  await expect(accept(page)).toHaveAccessibleDescription("");
  mock.world.accounts.find(({ id }) => id === "acc-codex")!.budget = "not_set";
  mock.changed();
  await expect(changed(page)).toContainText("what Codex costs or may do");
  await expect(accept(page)).toHaveAccessibleDescription("Off until you have read what changed.");
  await changed(page).getByRole("button", { name: "I read what changed" }).click();
  await expect(accept(page)).toHaveAccessibleDescription("");
  await expect(decide(page)).toContainText("Nothing starts before you decide what Codex may spend.");
  for (const name of ["Write a month as CSV", "Name the kept edits in the export"]) await takes(line(page, name), /Ask me first/);
  await expect(acceptAll(page)).toHaveAccessibleDescription("");
  // What an account costs that nothing uses here is no news.
  const account = mock.world.accounts.find(({ id }) => id === "acc-codex")!;
  account.pays = "Your own card.";
  account.name = "Other plan";
  mock.changed();
  await expect(page.getByText("The Lead, with Other plan")).toBeVisible();
  await expect(changed(page)).toHaveCount(0);
  await acceptAll(page).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
});

test("each line says when it starts, and the tap holds if somebody else signed in", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [format, kept, button] = mock.proposes().tasks;
  const starts = { accountId: "acc-codex", phases: ["Build", "Review"] };
  const over = { ...button!.waits[1]!, says: `${button!.waits[1]!.says} That is so already.`, reached: true };
  mock.proposes({ tasks: [
    { ...format!, starts, waits: [over] },
    { ...kept!, starts, waits: [over, button!.waits[1]!] },
    { ...button!, approves: true, starts: { ...starts, phases: ["Review"] }, waits: [], workflow: { ...button!.workflow, packFrom: "bundle" } },
  ] });
  const codex = mock.world.accounts.find(({ id }) => id === "acc-codex")!;
  codex.signedIn = "somebody-1";
  delete codex.runsAs;
  await orchard.open(AT);
  await expect(line(page, "Export button")).toContainText(/Only Review starts by itself, with.*Codex chooses the model/);
  // What is over holds nothing back, so only the brief still has it.
  await expect(line(page, "Write a month as CSV")).toContainText("That is so already.");
  await line(page, "Write a month as CSV").getByText("All about it", { exact: true }).click();
  await expect(line(page, "Write a month as CSV")).not.toContainText("That is so already.");
  await details(decide(page));
  const when = decide(page).getByRole("definition").getByRole("listitem").filter({ hasText: /^“/ });
  await expect(when).toHaveText([
    "“Write a month as CSV”: Build starts right after your tap. Review starts once the phase before is accepted.",
    "“Name the kept edits in the export”: Build starts as soon as no wait holds it back. That can be right after your tap. Review starts once the phase before is accepted and no wait holds it back.",
    "“Export button”: Review starts once the phase before is accepted.",
  ]);
  await expect(decide(page)).toContainText("Runs asThe person who is signed in to Codex now. If that is somebody else later, it asks you before each start.");
  await expect(line(page, "Export button")).toContainText("Its workflow Build and review comes from the pack engineering, which is not Orchard’s own.");
  await audit(page);
  // A wait that ends makes the start certain, so the owner reads that first.
  mock.world.proposals[0]!.tasks[1]!.waits[1]!.reached = true;
  mock.changed([], ["prj-orchard"]);
  await expect(when.nth(1)).toContainText("Build starts right after your tap.");
  await expect(changed(page)).toContainText("the waits of “Name the kept edits in the export”");
  await changed(page).getByRole("button", { name: "I read what changed" }).click();
  await expect(accept(page), "the focus goes on to what was held back").toBeFocused();
  codex.signedIn = "somebody-2";
  mock.changed();
  await expect(changed(page)).toContainText("Changed while you were here: who is signed in to Codex. Nothing was sent.");
  await expect(accept(page)).toHaveAccessibleDescription("Off until you have read what changed.");
  await changed(page).getByRole("button", { name: "I read what changed" }).click();
  await accept(page).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(lists(orchard).at(-1)!.body["starts"]).toMatchObject([{ signedIn: "somebody-2" }, { signedIn: "somebody-2" }, { signedIn: "somebody-2" }]);
});

test("at its limit an account starts nothing right after the tap", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [format, , button] = mock.proposes().tasks;
  mock.proposes({ tasks: [format!, { ...format!, key: "later", title: "Later", waits: [button!.waits[1]!] }] });
  mock.world.accounts.find(({ id }) => id === "acc-codex")!.limit = { until: new Date(Date.now() + 3_600_000).toISOString(), guessed: false };
  await orchard.open(AT);
  const starts = decide(page).getByRole("group", { name: "Starts with Codex" });
  await expect(decide(page)).not.toContainText("past its limit");
  await details(decide(page));
  await expect(decide(page).getByRole("definition").getByRole("listitem").filter({ hasText: /^“/ })).toHaveText([
    "“Write a month as CSV”: Build starts once Codex is past its limit. Review starts once the phase before is accepted.",
    "“Later”: Build starts once no wait holds it back and Codex is past its limit. Review starts once the phase before is accepted and no wait holds it back.",
  ]);
  await expect(starts).toContainText("Codex is at its usage limit, probably until");
  await expect(decide(page)).not.toContainText("right after your tap");
});

test("nothing can start by itself on a tool that does not say who is signed in", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.proposes();
  usual(orchard);
  delete mock.world.accounts.find(({ id }) => id === "acc-codex")!.runsAs;
  await orchard.open(AT);
  const format = line(page, "Write a month as CSV");
  const open = await picker(format);
  await expect(open.locator("[data-row]").filter({ hasText: "Codex chooses the model" }).last()).toHaveAttribute("aria-disabled", "true");
  await expect(open).toContainText("This tool does not say who is signed in at the moment.");
  await page.keyboard.press("Escape");
  await expect(format).toContainText("This tool does not say who is signed in at the moment.");
  await expect(accept(page)).toHaveAccessibleDescription(/^“Write a month as CSV” cannot start by itself\. This tool does not say/);
  for (const one of [format, line(page, "Name the kept edits in the export")]) {
    await expect(one).toContainText("Codex: This tool does not say who is signed in at the moment.");
    await expect(one).toContainText("Nothing of it starts");
    await takes(one, /Ask me first/);
  }
  await expect(decide(page)).toContainText("Nothing starts. Each task asks you first.");
  await expect(acceptAll(page)).toHaveAccessibleDescription("");
});

test("the menu beside the button changes what it says, and only the button accepts", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.proposes();
  usual(orchard);
  await orchard.open(AT);
  const format = line(page, "Write a month as CSV");
  await expect(decide(page)).toContainText("2 of 3 start by themselves with Codex, which chooses the model");
  await expect(accept(page)).toHaveAccessibleDescription("");
  // Both stand inside the page, also on a phone, and side by side.
  const [button, menu] = [await accept(page).boundingBox(), await ways(page).boundingBox()];
  expect(menu!.x).toBeGreaterThanOrEqual(button!.x + button!.width);
  expect(menu!.x + menu!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(Math.abs(menu!.y + menu!.height - button!.y - button!.height)).toBeLessThan(1);

  await ways(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio")).toHaveText(["Accept and start when ready", "Accept, start later"]);
  await expect(page.getByRole("menuitemradio", { name: "Accept and start when ready" })).toBeChecked();
  await audit(page);
  await page.getByRole("menuitemradio", { name: "Accept, start later" }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(accept(page)).toHaveCount(0);
  const later = decide(page).getByRole("button", { name: "Accept, start later" });
  await expect(later).toHaveAccessibleDescription("");
  await expect(decide(page)).toContainText("Nothing starts. Each task asks you first.");
  await expect(decide(page).getByRole("group", { name: /^Starts with/ })).toHaveCount(0);
  await expect(format).toContainText("It asks you before each start.");
  expect(lists(orchard), "the menu sends nothing").toEqual([]);
  await audit(page);

  await later.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(lists(orchard)).toHaveLength(1);
  expect(lists(orchard)[0]!.body).toMatchObject({ proposal: 4, starts: [] });
  expect(lists(orchard)[0]!.body).not.toHaveProperty("usual");
  // It pauses nothing: what is approved and free waits for the owner, and what waits for another task does not.
  const kinds = (name: string) => { const { id } = mock.world.tasks.find((task) => task.title === name)!; return mock.inbox().filter((item) => item.taskId === id && item.section === "needs_you").map(({ kind }) => kind); };
  expect(["Write a month as CSV", "Name the kept edits in the export", "Export button"].map(kinds)).toEqual([["start"], ["start"], ["approve_design"]]);
});

test("a line that nobody can start says so there, and the rest is accepted and starts", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.proposes();
  usual(orchard, "acc-claude");
  const claude = mock.world.accounts.find(({ id }) => id === "acc-claude")!;
  await orchard.open(AT);
  const kept = line(page, "Name the kept edits in the export");
  for (const name of ["Codex", "Claude Code"]) await expect(decide(page).getByRole("group", { name: `Starts with ${name}` })).toContainText(`1 of 3 starts by itself with ${name}`);
  // One start less than the owner read is news too.
  Object.assign(claude, { available: false, why: "Claude Code is signed out." });
  mock.changed();
  await expect(changed(page)).toContainText("what Claude Code costs or may do");
  await expect(accept(page)).toHaveAccessibleDescription("Off until you have read what changed.");
  await changed(page).getByRole("button", { name: "I read what changed" }).click();
  await expect(kept).toContainText("Claude Code: Claude Code is signed out. Nothing of it starts.");
  await expect(decide(page)).toContainText("1 of 3 starts by itself with Codex, which chooses the model");
  await expect(accept(page)).toHaveAccessibleDescription("");
  await audit(page);
  // By the time of the tap it could start. The owner reads that first.
  Object.assign(claude, { available: true });
  delete claude.why;
  mock.changed();
  await expect(changed(page)).toContainText("what Claude Code costs or may do");
  await expect(accept(page)).toHaveAccessibleDescription("Off until you have read what changed.");
  Object.assign(claude, { available: false, why: "Claude Code is signed out." });
  mock.changed();
  await expect(kept).toContainText("Nothing of it starts");
  await changed(page).getByRole("button", { name: "I read what changed" }).click();
  await accept(page).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(lists(orchard)[0]!.body).toMatchObject({ starts: [{ key: "format", accountId: "acc-codex" }] });
  expect(lists(orchard)[0]!.body).not.toHaveProperty("usual");
});

test("a workflow assigns its only step when there is no task agent", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [, kept] = mock.proposes().tasks;
  kept!.starts = { phases: ["Build"], suggestedModels: [{ step: "Build", model: "sonnet" }] };
  mock.proposes({ tasks: [kept!] });
  for (const task of mock.world.tasks) if (task.projectId === "prj-orchard") for (const one of task.phaseDetails) delete one.run;
  mock.offers.set("acc-claude", [{ name: "sonnet", standsFor: "claude-sonnet-5-6" }]);
  mock.world.accounts.find((a) => a.id === "acc-claude")!.budget = "no_limit";
  await orchard.open(AT);
  await expect(decide(page)).toContainText(/Build.*Claude Code.*Sonnet/);
  await expect(decide(page)).not.toContainText("Nothing starts");
  await accept(page).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(lists(orchard)[0]!.body).toMatchObject({ starts: [{ key: "kept", agents: [{ phaseId: "Build", accountId: "acc-claude", signedIn: "somebody-1", asks: { model: "claude-sonnet-5-6" } }] }] });
});

test("without any agent for a line the owner chooses one, or starts it later", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [, kept] = mock.proposes().tasks;
  mock.proposes({ tasks: [kept!] });
  for (const task of mock.world.tasks) if (task.projectId === "prj-orchard") for (const one of task.phaseDetails) delete one.run;
  await orchard.open(AT);
  const own = line(page, "Name the kept edits in the export");
  await expect(own).toContainText("Choose an agent first. Nothing of it starts.");
  await expect(accept(page)).toHaveAccessibleDescription("“Name the kept edits in the export” cannot start by itself. Choose an agent first. Or choose “Ask me first” for it.");
  await takes(own, /^Codex/);
  await expect(decide(page)).toContainText("It starts by itself with Codex, which chooses the model");
  await accept(page).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(lists(orchard)[0]!.body).toMatchObject({ starts: [{ key: "kept", accountId: "acc-codex" }] });
  expect(lists(orchard)[0]!.body, "the owner named it themselves").not.toHaveProperty("usual");
});

test("in a project without a default the line says whether its agent worked here last or is only what Orchard suggests", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [, kept] = mock.proposes().tasks;
  mock.proposes({ tasks: [kept!] });
  for (const one of mock.world.accounts) if (one.id !== "acc-codex") one.available = false;
  await orchard.open(AT);
  const own = line(page, "Name the kept edits in the export");
  await expect(own).toContainText("As last time");
  for (const task of mock.world.tasks) if (task.projectId === "prj-orchard") { delete task.agent; for (const one of task.phaseDetails) delete one.run; }
  await page.reload();
  await expect(own).toContainText("Orchard suggests this");
  await expect(own).not.toContainText("As last time");
});

test("another usual agent is read first, and the Host refuses a tap that did not know it", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.proposes();
  mock.world.accounts.find(({ id }) => id === "acc-claude")!.budget = "no_limit";
  usual(orchard, "acc-codex", "gpt-small");
  await orchard.open(AT);
  await expect(decide(page)).toContainText("2 of 3 start by themselves with Codex, gpt-small");
  // It changes while the tap is on its way, so the page has not heard of it.
  await page.route("**/proposals/accept", (route) => { usual(orchard, "acc-claude"); return route.fallback(); }, { times: 1 });
  await accept(page).click();
  await expect(decide(page).getByRole("alert")).toContainText("This has changed since the page showed it.");
  expect(mock.world.proposals[0]!.state).toBe("open");
  await expect(changed(page)).toContainText("the agent that it starts with");
  await expect(accept(page)).toHaveAccessibleDescription("Off until you have read what changed.");
  await changed(page).getByRole("button", { name: "I read what changed" }).click();
  await expect(decide(page)).toContainText(/1 of 3 starts by itself with\s+Codex, which chooses the model.*1 of 3 starts by itself with\s+Claude Code, which chooses the model, on your Claude plan/s);
  await accept(page).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(lists(orchard).at(-1)!.body).toMatchObject({ starts: [{ key: "format", accountId: "acc-codex" }, { key: "kept", accountId: "acc-claude" }], usual: { agent: { accountId: "acc-claude" } } });
});

test("two tasks are both of them, and the way to another list keeps its words apart", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [format, kept, button] = mock.proposes().tasks;
  mock.world.proposals = [];
  usual(orchard);
  mock.proposes({ tasks: [format!, kept!], message: { n: 1, text: "A first wish" } });
  mock.proposes({ tasks: [button!, { ...button!, key: "second", title: "Import button" }], message: { n: 2, text: "Something else" } });
  await orchard.open(`${AT}?message=1`);
  await expect(decide(page)).toContainText("Both start by themselves with Codex, which chooses the model");
  await expect(decide(page)).toContainText("You approve the briefs of “Write a month as CSV” and “Name the kept edits in the export”.");
  const other = page.getByRole("link", { name: "2 new tasks, for “Something else”" });
  // A blank at the end of a flex item is not drawn, and only what is drawn says so.
  expect(await other.evaluate((link) => (link as HTMLElement).innerText)).toBe("2 new tasks, for “Something else”");
  await other.click();
  await expect(decide(page).getByRole("button", { name: "Accept both", exact: true })).toBeVisible();
});

test("while the project is paused the page says that nothing starts yet", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.proposes();
  await orchard.open(AT);
  await expect(accept(page)).toHaveAccessibleDescription("");
  await expect(decide(page)).not.toContainText("goes on");
  mock.project("prj-orchard").paused = { number: 1, at: new Date().toISOString(), by: "Drew", goesOn: [] };
  mock.changed([], ["prj-orchard"]);
  await expect(changed(page)).toContainText("that the project is paused now");
  await expect(decide(page)).toContainText("start by themselves once the project goes on, with Codex, which chooses the model");
  await changed(page).getByRole("button", { name: "I read what changed" }).click();
  // It goes on in another window, and the tap is faster than the news of it.
  await page.route("**/proposals/accept", (route) => { delete mock.project("prj-orchard").paused; return route.fallback(); }, { times: 1 });
  await accept(page).click();
  await expect(decide(page).getByRole("alert")).toContainText("The project is not paused any more. Look at it again.");
  await changed(page).getByRole("button", { name: "I read what changed" }).click();
  await accept(page).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(lists(orchard).map(({ body }) => body["pause"])).toEqual([1, undefined]);
});

test("only one of the two taps is possible at a time, and the focus stays when another window decides", async ({ page, orchard }) => {
  const { mock } = orchard;
  const list = mock.proposes();
  await orchard.open(AT);
  const decline = decide(page).getByRole("button", { name: "Decline", exact: true });
  const pendingChange = mock.holdChange();
  await accept(page).click();
  await pendingChange.asked;
  await expect(decline).toHaveAccessibleDescription("Off while the list is being accepted.");
  pendingChange.release();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();

  mock.proposes({ tasks: list.tasks.map(({ taskId: _, ...one }) => one) });
  const declining = mock.holdChange();
  await decline.click();
  await declining.asked;
  await expect(accept(page)).toHaveAccessibleDescription("Off while the list is being declined.");
  declining.release();
  await expect(page.getByText("Declined", { exact: true })).toBeVisible();

  for (const what of ["button", "choice"]) {
    const next = mock.proposes();
    await expect(page.getByText("Needs your decision")).toBeVisible();
    if (what === "choice") await (await picker(line(page, "Write a month as CSV"))).getByRole("button", { name: /^Ask me first/ }).focus();
    else await decline.focus();
    next.state = "declined";
    mock.changed([], ["prj-orchard"]);
    await expect(page.getByText("Declined", { exact: true })).toBeVisible();
    await expect(title(page)).toBeFocused();
  }
});

test("a newer list is never accepted by a tap that was meant for the older one", async ({ page, orchard }) => {
  const { mock } = orchard;
  const list = mock.proposes();
  await orchard.open(AT);
  await takes(line(page, "Write a month as CSV"), /Ask me first/);
  mock.proposes({ tasks: list.tasks.map((one) => (one.key === "format" ? { ...one, outcome: "A month and a week." } : one)) });
  await expect(changed(page).last()).toContainText("the list, because the Lead sent a new one");
  await expect(accept(page)).toHaveAccessibleDescription("Off until you have read what changed.");
  await expect(decide(page).getByRole("button", { name: "Decline", exact: true })).toHaveAccessibleDescription("Off until you have read what changed.");
  // What they chose for the old list says nothing about this one.
  await expect(chosen(line(page, "Write a month as CSV"))).toHaveAccessibleName(/: Codex chooses the model/);
  await expect(line(page, "Write a month as CSV")).toContainText("A month and a week.");
  await changed(page).last().getByRole("button", { name: "I read what changed" }).click();
  await accept(page).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(lists(orchard).map(({ body }) => body["proposal"])).toEqual([5]);
});

test("a tap rests on the flag and the branch that are on screen", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [, , button] = mock.proposes().tasks;
  const list = mock.proposes({ tasks: [{ ...button!, waits: button!.waits.slice(1) }], flags: [{ taskId: "t-late", flag: "late-saves" }] });
  await orchard.open(AT);
  await line(page, "Export button").getByText("All about it", { exact: true }).click();
  await expect(line(page, "Export button")).toContainText("Its flag is late-saves.");
  list.flags = [{ taskId: "t-late" }];
  mock.project("prj-orchard").base = "main";
  mock.changed([], ["prj-orchard"]);
  await expect(changed(page)).toContainText("the base branch of the project, from next to main and the flag of a task that this list waits for");
  await expect(line(page, "Export button")).not.toContainText("Its flag is");
  await changed(page).getByRole("button", { name: "I read what changed" }).click();
  await decide(page).getByRole("button", { name: "Accept" }).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(lists(orchard).map(({ body }) => [body["base"], body["flags"]])).toEqual([["main", [{ taskId: "t-late" }]]]);
});

test("a tap rests on the branch outside too, which the name of the base branch does not say", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.proposes();
  await orchard.open(AT);
  await expect(accept(page)).toBeEnabled();
  mock.project("prj-orchard").startsFrom = "elsewhere";
  mock.changed([], ["prj-orchard"]);
  await expect(changed(page)).toContainText("the branches that work in this project starts from");
  await expect(accept(page)).toHaveAttribute("aria-disabled", "true");
  await changed(page).getByRole("button", { name: "I read what changed" }).click();
  await accept(page).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(lists(orchard).map(({ body }) => body["startsFrom"])).toEqual(["elsewhere"]);
});

test("what changes under closed details is named, and holds the tap back", async ({ page, orchard }) => {
  const { mock } = orchard;
  const list = mock.proposes();
  usual(orchard);
  await orchard.open(AT);
  await expect(accept(page)).toHaveAccessibleDescription("");
  const format = list.tasks[0]!;
  for (const [change, words] of [
    [() => { format.workflow = { ...format.workflow, packFrom: "bundle" }; }, "the workflow of “Write a month as CSV”"],
    [() => { format.flag = "month-export"; }, "the flag of “Write a month as CSV”"],
    [() => { format.initiativeId = "i-handoff"; }, "the initiative of “Write a month as CSV”"],
    [() => { list.checks = [...list.checks, { name: "Another check", command: ["true"] }]; }, "the checks that test the work"],
    [() => { mock.world.accounts.find(({ id }) => id === "acc-codex")!.reach = "Everything."; }, "what Codex costs or may do"],
    [() => { mock.project("prj-orchard").base = "main"; }, "the base branch of the project, from next to main"],
  ] as const) {
    change();
    mock.changed([], ["prj-orchard"]);
    await expect(changed(page)).toContainText(`Changed while you were here: ${words}. Nothing was sent.`);
    await expect(accept(page)).toHaveAccessibleDescription("Off until you have read what changed.");
    await changed(page).getByRole("button", { name: "I read what changed" }).click();
    await expect(accept(page)).toHaveAccessibleDescription("");
  }
  await expect(line(page, "Write a month as CSV")).toContainText("which is not Orchard’s own");
});

test("a list whose work nothing will test says so in front", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.project("prj-orchard").checks = [];
  mock.proposes();
  await orchard.open(AT);
  await expect(decide(page)).toContainText("This project has no checks.");
});

test("a refusal says why in the Host’s words, and creates nothing", async ({ page, orchard }) => {
  const { mock } = orchard;
  const list = mock.proposes();
  list.checks = [...list.checks, { name: "Another check", command: ["true"] }];
  await orchard.open(AT);
  const before = mock.world.tasks.length;
  await accept(page).click();
  await expect(decide(page).getByRole("alert")).toContainText("Nothing was created. The checks of this project have changed since the Lead made this list. Ask it for a new one.");
  expect(mock.world.tasks).toHaveLength(before);
  await expect(accept(page)).toBeVisible();
});

test("declining creates nothing and leads to the Lead, and a lost answer changes nothing twice", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.proposes();
  await orchard.open("projects/prj-orchard");
  await page.getByRole("main").getByRole("link", { name: "3 new tasks" }).click();
  await expect(decide(page).getByRole("link", { name: "Ask the Lead for changes" })).toHaveAttribute("href", "#/projects/prj-orchard/proposal?panel=lead.prj-orchard");
  const before = mock.world.tasks.length;
  mock.loseAnswers = true;
  await decide(page).getByRole("button", { name: "Decline", exact: true }).click();
  await expect(page.getByText(/it is not known whether this happened/).first()).toBeVisible();
  mock.loseAnswers = false;
  await expect(page.getByText("Declined", { exact: true })).toBeVisible();
  expect(mock.world.tasks).toHaveLength(before);
  await expect(decide(page)).toHaveCount(0);
  await audit(page);
  await page.getByRole("link", { name: "Tell the Lead what should be different" }).click();
  await expect(page.getByRole("heading", { name: "The Lead of Orchard" })).toBeVisible();
});

test("a long design is shown as a whole before it can be approved, and names stay inside the page", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [one] = mock.proposes().tasks;
  mock.proposes({
    tasks: [{
      ...one!, title: "Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz".repeat(2), outcome: "予定の変更をチーム全員に知らせる", workflow: { ...one!.workflow, name: "x".repeat(200), pack: "y".repeat(200) },
      design: `## Outcome\n\n${"A line.\n".repeat(2100)}The very end.`,
    }],
  });
  await orchard.open(AT);
  await expect(title(page)).toHaveText("1 new task from the Lead");
  const button = decide(page).getByRole("button", { name: "Accept" });
  await expect(button).toHaveAccessibleDescription(/^First show the whole brief of “Rind/);
  await expect(page.getByText("The very end.")).toHaveCount(0);
  await page.getByRole("button", { name: "Show all of it" }).click();
  await expect(page.getByText("The very end.")).toBeVisible();
  await expect(page.getByRole("group", { name: "Its brief" })).toBeFocused();
  await expect(button).toHaveAccessibleDescription("");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("the yes to several briefs names each task and lets an agent only design", async ({ page, orchard }) => {
  const { mock } = orchard;
  usual(orchard);
  const [first, kept, button] = mock.proposes().tasks;
  const phases = [{ ...first!.workflow.phases[0]!, name: "Draft the design", readOnly: true, designs: true as const }, ...first!.workflow.phases];
  const briefs = [first!, kept!, button!].map((one) => ({ ...one, isBrief: true, workflow: { ...one.workflow, phases }, ...(one.approves && { starts: { phases: ["Draft the design"] } }) }));
  mock.proposes({ tasks: briefs });
  await orchard.open(AT);
  await expect(decide(page)).toContainText("Agents only design “Write a month as CSV” and “Name the kept edits in the export”. You approve each design before anything is built.");
  await expect(decide(page)).not.toContainText("You approve the brief");
  await expect(decide(page).getByRole("group", { name: "Starts with Codex" })).toContainText("2 of 3 start by themselves with Codex, which chooses the model");
  await expect(line(page, "Export button")).toContainText("Nothing of it starts. Its brief stays a draft, and you send it later.");
  await expect(line(page, "Write a month as CSV")).not.toContainText("Only Draft the design");
  // Every step and its model stand there before the yes, and what each may do is one tap away.
  const format = line(page, "Write a month as CSV");
  await expect(way(format)).toHaveText(/^Build and review: Build \(Draft the design, Build, Review\) · .*Codex chooses the model/);
  await way(format).click();
  await expect(format.getByRole("list", { name: "Phases" }).getByRole("listitem").filter({ hasText: /^(Draft|Build may|Review)/ })).toHaveText([/^Draft the design reads only, changes no files, with .*Codex/, /^Build may change files, with .*Codex/, /^Review reads only, changes no files, with .*Codex/]);
  await expect(format).toContainText("You approve the design before anything is built.");
  await takes(format, "Claude");
  await expect(way(format), "another agent is another choice").toHaveText(/Claude Code chooses the model/);
  await details(decide(page));
  await expect(decide(page).getByRole("listitem").filter({ hasText: "right after" })).toHaveText(["Write a month as CSV", "Name the kept edits in the export"].map((name) => `“${name}”: Draft the design starts right after your tap. Building starts only after you approve the design.`));
  await expect(decide(page)).toContainText("Nothing. They read the repository and write only a design.");
  await audit(page);
  await accept(page).click();
  await expect.poll(() => lists(orchard).length).toBe(1);
  expect(lists(orchard)[0]!.body).toMatchObject({ starts: [{ key: "format", accountId: "acc-claude" }, { key: "kept", accountId: "acc-codex" }] });
});

test("one signed-in account offers the workflow model and the tap keeps it only on Review", async ({ page, orchard }) => {
  const { mock } = orchard;
  usual(orchard);
  const [first] = mock.proposes().tasks;
  first!.starts!.suggestedModels = [{ step: "Review", model: "sonnet" }];
  mock.offers.set("acc-claude", [{ name: "sonnet", standsFor: "claude-sonnet-5-6" }]);
  mock.world.accounts.find(({ id }) => id === "acc-claude")!.budget = "no_limit";
  await orchard.open(AT);
  await expect(page.getByRole("button", { name: /^Agent for Review:/ })).toContainText("Sonnet");
  await expect(decide(page)).toContainText(/Review ·\s+Claude Code, Sonnet/);
  await expect(page.getByText("from the task", { exact: false }).first()).toBeVisible();
  await accept(page).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(lists(orchard)[0]!.body["starts"]).toEqual([
    expect.objectContaining({ accountId: "acc-codex", agents: [{ phaseId: "Review", accountId: "acc-claude", signedIn: "somebody-1", asks: { model: "claude-sonnet-5-6" } }] }),
    expect.not.objectContaining({ agents: expect.anything() }),
  ]);
  await expect(line(page, "Write a month as CSV")).toContainText(/Review ·\s+Claude Code, Sonnet/);
});

test("an ambiguous model and a lost Lead suggestion each wait for the owner's choice", async ({ page, orchard }) => {
  const { mock } = orchard;
  usual(orchard);
  const [first, second] = mock.proposes().tasks;
  first!.starts!.suggestedModels = [{ step: "Review", model: "sonnet" }];
  second!.starts!.suggestedModels = [{ step: "Review", accountId: "gone", model: "missing-model" }];
  const claude = mock.world.accounts.find(({ id }) => id === "acc-claude")!;
  mock.world.accounts.push({ ...claude, id: "another", name: "Other plan" });
  for (const id of ["acc-claude", "another"]) mock.offers.set(id, [{ name: "sonnet", standsFor: "claude-sonnet-5-6" }]);
  await orchard.open(AT);
  await expect(page.getByText("sonnet · Choose an account.")).toBeVisible();
  await expect(page.getByText("missing-model · Choose an account.")).toBeVisible();
  await expect(accept(page)).toHaveAccessibleDescription(/Choose an available agent for each step/);
  for (const name of [first!.title, second!.title]) {
    await line(page, name).getByRole("button", { name: /^Agent for Review:/ }).click();
    const picker = page.getByRole("dialog", { name: "Agent for Review" });
    await expect(picker.locator("[data-row]").first()).toHaveText("Same as the task");
    await picker.getByRole("button", { name: "Same as the task" }).click();
  }
  await accept(page).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(JSON.stringify(lists(orchard)[0]!.body)).not.toContain("agents");
});

test("a short name for a reviewer waits for the full name", async ({ page, orchard }) => {
  usual(orchard);
  const [first] = orchard.mock.proposes().tasks;
  first!.starts!.suggestedModels = [{ step: "Review", accountId: "acc-claude", model: "opus" }];
  let answer = () => {};
  const late = new Promise<void>((done) => (answer = done));
  await page.route("**/api/step-plan?**", async (route) => {
    if (new URL(route.request().url()).searchParams.get("model") === "opus") {
      await late;
      orchard.mock.offers.set("acc-claude", [{ name: "opus", standsFor: "claude-opus-5" }]);
    }
    await route.fallback();
  });
  await orchard.open(AT);
  await expect(page.getByRole("button", { name: /^Agent for Review:/ })).toBeVisible();
  await expect(accept(page)).toHaveAccessibleDescription(/full name/);
  answer();
  await expect(decide(page)).toContainText(/Review ·\s+Claude Code, Opus/);
  await accept(page).click();
  await expect.poll(() => lists(orchard).length).toBe(1);
  expect(lists(orchard)[0]!.body["starts"]).toMatchObject([{ agents: [{ asks: { model: "claude-opus-5" } }] }, {}]);
});

test("an unfunded review lets Build start and names the step that waits", async ({ page, orchard }) => {
  usual(orchard);
  const [first] = orchard.mock.proposes().tasks;
  first!.starts!.suggestedModels = [{ step: "Review", accountId: "acc-claude", model: "claude-opus-5" }];
  orchard.mock.offers.set("acc-claude", [{name:"claude-opus-5"}]);
  orchard.mock.world.accounts.find((a) => a.id === "acc-claude")!.budget = "not_set";
  await orchard.open(AT);
  const task = line(page, first!.title);
  await expect(task).toContainText("Review waits until you decide what Claude Code may spend");
  await expect(task.getByRole("link", {name: "decide what Claude Code may spend"})).toBeVisible();
  await expect(task).not.toContainText("Nothing starts");
  await accept(page).click();
  await expect.poll(() => lists(orchard).length).toBe(1);
});

test("a suggested step shows the bill before opening the picker", async ({ page, orchard }) => {
  usual(orchard);
  const [first] = orchard.mock.proposes().tasks;
  first!.starts!.suggestedModels = [{ step: "Review", accountId: "acc-claude", model: "claude-opus-5" }];
  const pays = "By use, whoever gets the bill of gateway.example.";
  Object.assign(orchard.mock.world.accounts.find((a) => a.id === "acc-claude")!, { billed:"by_use", byUse:{mark:"m",number:1}, pays });
  await orchard.open(AT);
  await expect(line(page, first!.title)).toContainText(pays);
});

test("the proposal attributes the change to the agent of Build", async ({ page, orchard }) => {
  usual(orchard);
  const [first] = orchard.mock.proposes().tasks;
  first!.starts!.suggestedModels = [{ step: "Build", accountId: "acc-claude", model: "claude-opus-5" }];
  orchard.mock.offers.set("acc-claude", [{name:"claude-opus-5"}]);
  await orchard.open(AT);
  await details(decide(page));
  const facts = decide(page).locator("dl").filter({hasText:"Changes files"});
  await expect(facts.filter({hasText:"Claude Code"})).toContainText('Build of “Write a month as CSV”');
  await expect(facts.filter({hasText:"Codex"})).not.toContainText('Build of “Write a month as CSV”');
});

test("a signed-out step names the reviewer and offers the way to sign in", async ({ page, orchard }) => {
  usual(orchard);
  const [first] = orchard.mock.proposes().tasks;
  first!.starts!.suggestedModels = [{ step: "Review", accountId: "acc-claude", model: "claude-opus-5" }];
  Object.assign(orchard.mock.world.accounts.find((a) => a.id === "acc-claude")!, { available: false, why: "Claude Code is signed out." });
  await orchard.open(AT);
  const task = line(page, first!.title);
  await expect(task).toContainText("Review needs Claude Code. Claude Code is signed out.");
  await expect(task.getByRole("link", { name: "Agents and plans" })).toBeVisible();
  await expect(accept(page)).toHaveAccessibleDescription(/Choose an available agent for each step/);
});

test("the proposed account cannot disappear into the default without a new look", async ({ page, orchard }) => {
  const { mock } = orchard;
  usual(orchard, "acc-codex", "model-a");
  mock.proposes().tasks[0]!.starts!.suggestedModels = [{ step: "Review", model: "model-a" }];
  mock.offers.set("acc-claude", [{ name: "model-a" }]);
  await orchard.open(AT);
  await expect(decide(page)).toContainText(/Review ·\s+Claude Code/);
  mock.offers.set("acc-codex", [{ name: "model-a" }]);
  mock.changed();
  await expect(changed(page)).toContainText("the proposed account for a step");
  await expect(accept(page)).toBeDisabled();
});

test("the unused task account holds back no step in the proposal", async ({ page, orchard }) => {
  const { mock } = orchard;
  usual(orchard);
  for (const line of mock.proposes().tasks.filter((one) => one.starts)) {
    line.starts!.suggestedModels = line.starts!.phases.map((step) => ({ step, accountId: "acc-claude", model: "claude-opus-5" }));
  }
  mock.offers.set("acc-claude", [{ name: "claude-opus-5" }]);
  mock.world.accounts.find((a) => a.id === "acc-claude")!.budget = "no_limit";
  mock.world.accounts.find((a) => a.id === "acc-codex")!.budget = "not_set";
  Object.assign(mock.world.accounts.find((a) => a.id === "acc-codex")!, { available: false, why: "Signed out." });
  await orchard.open(AT);
  await expect(decide(page)).toContainText(/Review ·\s+Claude Code/);
  await expect(decide(page)).not.toContainText("Nothing starts");
  await expect(decide(page)).not.toContainText("what Codex may spend");
  await expect(accept(page)).toBeEnabled();
});

for (const tool of ["antigravity", "claude"] as const) {
  test(`the exact proposal model binds for ${tool} with no list or two aliases`, async ({ page, orchard }) => {
    const { mock } = orchard;
    usual(orchard);
    const model = tool === "claude" ? "opus" : "gemini";
    const account = mock.world.accounts.find((a) => a.id === "acc-claude")!;
    account.kind = tool;
    mock.proposes().tasks[0]!.starts!.suggestedModels = [{ step: "Review", accountId: account.id, model }];
    mock.offers.set(account.id, tool === "claude" ? [model, "latest"].map((name) => ({ name, standsFor: "claude-opus-5" })) : []);
    await orchard.open(AT);
    await expect(page.getByRole("button", { name: /^Agent for Review:/ })).toBeVisible();
    await expect(accept(page)).toBeEnabled();
    await accept(page).click();
    await expect.poll(() => lists(orchard).length).toBe(1);
    expect(lists(orchard)[0]!.body["starts"]).toMatchObject([{ agents: [{ asks: { model: tool === "claude" ? "claude-opus-5" : model } }] }, {}]);
  });
}

for (const picked of [false, true]) {
  test(`when two aliases move after ${picked ? "the owner picked" : "the Lead proposed"} a step the new model needs a look`, async ({ page, orchard }) => {
    const { mock } = orchard;
    usual(orchard);
    const offers = (version: number) => mock.offers.set("acc-claude", ["opus-current", "latest-opus"].map((name) => ({ name, standsFor: "claude-opus-" + version })));
    offers(5);
    mock.proposes().tasks[0]!.starts!.suggestedModels = [{ step: "Review", accountId: "acc-claude", model: picked ? "latest-opus" : "opus-current" }];
    await orchard.open(AT);
    if (picked) {
      await page.getByRole("button", { name: /^Agent for Review:/ }).click();
      const picker = page.getByRole("dialog", { name: "Agent for Review" });
      await picker.getByRole("button", { name: /Opus 5 \(opus-current\)/ }).first().click();
    }
    await expect(decide(page)).toContainText(/Review ·\s+Claude Code, Opus 5/);
    offers(6);
    mock.changed();
    await expect(changed(page)).toContainText("model");
    expect(lists(orchard)).toEqual([]);
    await changed(page).getByRole("button", { name: "I read what changed" }).click();
    await accept(page).click();
    await expect.poll(() => lists(orchard).length).toBe(1);
    expect(lists(orchard)[0]!.body["starts"]).toMatchObject([{ agents: [{ asks: { model: "claude-opus-6" } }] }, {}]);
  });
}

test("a task alias resolves even when its name has a dash", async ({ page, orchard }) => {
  const { mock } = orchard;
  usual(orchard);
  mock.proposes();
  usual(orchard, "acc-claude", "latest-opus");
  mock.offers.set("acc-claude", [{ name: "latest-opus", standsFor: "claude-opus-5" }]);
  await orchard.open(AT);
  await expect(decide(page)).toContainText("Opus 5");
  await accept(page).click();
  await expect.poll(() => lists(orchard).length).toBe(1);
  expect(lists(orchard)[0]!.body["starts"]).toMatchObject([{}, { asks: { model: "claude-opus-5" } }]);
});

test("a missing model list cannot hide an alias with a dash", async ({ page, orchard }) => {
  usual(orchard);
  const { mock } = orchard;
  mock.proposes().tasks[0]!.starts!.suggestedModels = [{ step: "Review", accountId: "acc-claude", model: "latest-opus" }];
  mock.offers.set("acc-claude", []);
  const prediction = page.waitForResponse((r) => r.url().includes("/api/step-plan?") && new URL(r.url()).searchParams.get("model") === "latest-opus");
  await orchard.open(AT);
  await expect(accept(page)).toBeDisabled();
  const { blocked } = await (await prediction).json();
  expect(blocked).toMatch(/cannot read the models/);
  await expect(page.getByText(blocked).first()).toBeVisible();
  mock.offers.set("acc-claude", [{ name: "latest-opus", standsFor: "claude-opus-5" }]);
  mock.changed();
  await expect(decide(page)).toContainText("Opus 5");
  await expect(accept(page)).toBeEnabled();
});

test("a list kept before the source was recorded does not claim to know the pack's origin", async ({ page, orchard }) => {
  const task = orchard.mock.proposes().tasks[0]!;
  delete task.workflow.packFrom;
  await orchard.open(AT);
  await expect(line(page, task.title)).toContainText(`The source of ${task.workflow.name} was not recorded.`);
  await expect(line(page, task.title)).not.toContainText("which is not Orchard’s own");
});

test("one yes shows the reviewers and keeps at least one", async ({ page, orchard }) => {
  const { mock } = orchard;
  usual(orchard);
  const first = mock.proposes().tasks[0]!;
  const names = ["Code", "Tests", "Docs"];
  const [build, review] = first.workflow.phases;
  first.workflow.phases = [build!, ...names.map((name) => ({ ...review!, name, partOf: "Review", parallel: true, optional: true }))];
  first.optional = names.map((name) => ({ name, part: "step", reviewGroup: "Review", may: "Read only", worth: "Look at " + name.toLowerCase(), on: false }));
  first.starts!.phases = ["Build", ...names];
  first.starts!.suggestedModels = [{ step: "Tests", accountId: "acc-claude", model: "claude-opus-5" }];
  mock.offers.set("acc-claude", [{ name: "claude-opus-5" }]);
  mock.world.accounts.find((a) => a.id === "acc-claude")!.budget = "no_limit";
  await orchard.open(AT);
  await expect(decide(page)).toContainText("3 reviewers, up to 12 runs");
  await page.getByRole("checkbox", { name: /Include Docs/ }).click();
  await page.getByRole("checkbox", { name: /Include Code/ }).click();
  await expect(page.getByRole("checkbox", { name: /Include Tests/})).toBeDisabled();
  await expect(decide(page)).toContainText("1 reviewer, up to 4 runs");
  await expect(decide(page)).toContainText(/Tests ·\s+Claude Code, Opus/);
  await accept(page).click();
  await expect.poll(() => lists(orchard).length).toBe(1);
  expect(lists(orchard)[0]!.body["optional"]).toMatchObject([{ chosen: [{ on: false }, { on: true }, { on: false }] }]);
});
