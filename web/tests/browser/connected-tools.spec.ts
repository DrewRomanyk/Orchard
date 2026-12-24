import { connected } from "../../mock/story.ts";
import { audit, expect, test } from "./orchard.ts";

const FILE = "'/Users/drew/Library/Application Support/Orchard/private/readers/e1'";

test("the owner lets a tool read, copies its line and takes it back", async ({ page, orchard }) => {
  await orchard.open("settings");
  await page.getByRole("link", { name: "Connected tools" }).click();
  await expect(page.locator("h1")).toHaveText("Connected tools");
  await expect(page.getByText("No tool is connected.")).toBeVisible();
  const allow = page.getByRole("button", { name: "Let it read" });
  await expect(allow).toHaveAccessibleDescription("Give it a name.");
  // What it means stands beside the tap, before it.
  const connect = page.getByRole("region", { name: "Let a connected tool read" });
  await expect(connect).toContainText("The names, titles, questions and summaries of every project go to the provider of that tool’s model. Who that is depends on the tool.");
  await expect(connect).toContainText("Whoever can open it can do the same as this tool, and so can every program that you start.");
  await audit(page);

  await page.getByLabel("Name").fill(" My laptop ");
  await allow.click();
  const tool = page.getByRole("article", { name: "My laptop" });
  await expect(tool.getByRole("heading", { name: "My laptop" })).toBeFocused();
  await expect(page.getByLabel("Name")).toHaveValue("");
  await expect(tool).toContainText("It has not read since Orchard started.");
  await expect(tool).toContainText("Orchard changes no settings of a tool.");
  const plain = `/usr/local/bin/orchard mcp --reader ${FILE}`;
  await expect(tool.locator("code:not(p code)")).toHaveText([`claude mcp add --scope user orchard -- ${plain}`, `codex mcp add orchard -- ${plain}`, plain]);
  await audit(page);

  await tool.getByRole("button", { name: "Take back from My laptop" }).click();
  await expect(page.getByText("No tool is connected.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "May read now" })).toBeFocused();
  const [given, taken] = orchard.sent();
  expect(given).toMatchObject({ path: "/api/readers", body: { name: "My laptop" } });
  expect(taken).toMatchObject({ path: "/api/readers/e1/take-back" });
});

test("each tool says when it read last, and whether it still can", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [used, cut] = [connected("e1", "Used"), connected("e2", "Cut off")];
  mock.world.readers.push({ ...used, lastUsedAt: new Date().toISOString() }, { ...cut, cutOff: true });
  await orchard.open("connected-tools");
  const one = (name: string) => page.getByRole("article", { name });
  await expect(one("Used")).toContainText("It read last at");
  await expect(one("Used").locator("code").first()).toBeHidden();
  await one("Used").getByText("Its line").click();
  await expect(one("Used").locator("code").first()).toBeVisible();
  await expect(one("Cut off")).toContainText("Its file could not be written, or somebody changed it. Take it back, then connect it again.");
  await expect(one("Cut off").getByText("Its line")).toHaveCount(0);
  await audit(page);
});

test("the list is loaded anew when the page opens, because no event says that a file changed", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.world.readers.push(connected("e1", "Mine"));
  await orchard.open("settings");
  const link = page.getByRole("link", { name: "Connected tools" });
  await link.click();
  const mine = page.getByRole("article", { name: "Mine" });
  await expect(mine).toContainText("You connected it at");
  await page.goBack();
  await expect(page.locator("h1")).toHaveText("Settings");
  // Nobody sends an event for this.
  mock.world.readers[0]!.cutOff = true;
  await link.click();
  await expect(mine).toContainText("It can’t read any more.");
});
