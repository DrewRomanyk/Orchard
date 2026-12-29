// Guards rights, data: which tools can read, how one ends that, and that a lost answer connects none twice
import { connected } from "../../mock/story.ts";
import { audit, expect, test } from "./orchard.ts";

const FILE = "'/Users/drew/Library/Application Support/Orchard/private/readers/e1'";
const PLAIN = `/usr/local/bin/orchard mcp --reader ${FILE}`;

test("the owner picks a tool, sees one command to copy, and disconnects from the menu", async ({ page, orchard }) => {
  await orchard.open("settings");
  await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Connected tools" }).click();
  await expect(page.locator("h1")).toHaveText("Connected tools");
  await expect(page.getByText("No tools connected.")).toBeVisible();

  const tools = page.getByRole("radiogroup", { name: "Tool" });
  const name = page.getByLabel("Name");
  const allow = page.getByRole("button", { name: "Allow reading" });

  // Choosing a tool prefills its name; Other clears it and asks for one.
  await expect(tools.getByRole("radio", { name: "Claude Code" })).toBeChecked();
  await expect(name).toHaveValue("Claude Code");
  await tools.getByRole("radio", { name: "Codex" }).check();
  await expect(name).toHaveValue("Codex");
  await tools.getByRole("radio", { name: "Other" }).check();
  await expect(name).toHaveValue("");
  await expect(allow).toHaveAccessibleDescription("Give it a name.");
  await tools.getByRole("radio", { name: "Claude Code" }).check();
  await expect(name).toHaveValue("Claude Code");

  const connect = page.getByRole("region", { name: "Connect a tool" });
  await expect(connect).toContainText("Shares names, titles, questions and summaries from every project with your model provider.");
  await audit(page);

  await allow.click();
  const tool = page.getByRole("article", { name: "Claude Code" });
  await expect(tool.getByRole("heading", { name: "Claude Code" })).toBeFocused();
  await expect(tool).toContainText("Not used since Orchard started");
  await expect(tool).toContainText("run claude mcp remove --scope user orchard first");
  // Exactly one command is shown, tailored to Claude Code.
  await expect(tool.locator("code:not(p code)")).toHaveText([`claude mcp add --scope user orchard -- ${PLAIN}`]);
  await tool.getByRole("radiogroup", { name: "Command format" }).getByRole("radio", { name: "Codex" }).check();
  await expect(tool.locator("code:not(p code)")).toHaveText([`codex mcp add orchard -- ${PLAIN}`]);
  await tool.getByRole("radiogroup", { name: "Command format" }).getByRole("radio", { name: "Other" }).check();
  await expect(tool.locator("code:not(p code)")).toHaveText([PLAIN]);
  await audit(page);

  // Disconnect lives inside the "…" menu.
  await expect(tool.getByRole("button", { name: "Disconnect Claude Code" })).toHaveCount(0);
  await tool.getByRole("button", { name: "More actions for Claude Code" }).click();
  await page.getByRole("menuitem", { name: "Disconnect" }).press("Enter");
  // By keyboard the focus goes into the question, and back to the menu's button.
  await expect(tool.getByRole("group", { name: "Disconnect Claude Code?" })).toBeFocused();
  await audit(page);
  await tool.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(tool.getByRole("button", { name: "More actions for Claude Code" })).toBeFocused();
  expect(orchard.sent()).toHaveLength(1);
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Disconnect" }).press("Enter");
  await tool.getByRole("button", { name: "Disconnect Claude Code" }).click();
  await expect(page.getByText("No tools connected.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Connected", exact: true })).toBeFocused();
  const [given, taken] = orchard.sent();
  expect(given).toMatchObject({ path: "/api/readers", body: { name: "Claude Code" } });
  expect(taken).toMatchObject({ path: "/api/readers/e1/take-back" });
});

test("each tool says when it was last used, and whether it still can read", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [used, cut] = [connected("e1", "Codex laptop"), connected("e2", "Cut off")];
  mock.world.readers.push({ ...used, lastUsedAt: new Date().toISOString() }, { ...cut, cutOff: true });
  await orchard.open("connected-tools");
  const one = (name: string) => page.getByRole("article", { name });
  await expect(one("Codex laptop")).toContainText("Last used");
  await expect(one("Codex laptop").locator("code:not(p code)")).toBeHidden();
  await one("Codex laptop").getByText("Setup command").click();
  await expect(one("Codex laptop").locator("code:not(p code)")).toHaveText([`codex mcp add orchard -- ${PLAIN}`]);
  await expect(one("Cut off")).toContainText("Can’t read any more. Disconnect and connect again.");
  await expect(one("Cut off").getByText("Setup command")).toHaveCount(0);
  await audit(page);
});

test("the list is loaded anew when the page opens, because no event says that a file changed", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.world.readers.push(connected("e1", "Mine"));
  await orchard.open("settings");
  const link = page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Connected tools" });
  await link.click();
  const mine = page.getByRole("article", { name: "Mine" });
  await expect(mine).toContainText("Not used since Orchard started");
  await page.goBack();
  await expect(page.locator("h1")).toHaveText("Settings");
  // Nobody sends an event for this.
  mock.world.readers[0]!.cutOff = true;
  await link.click();
  await expect(mine).toContainText("Can’t read any more.");
});

test("while nobody knows whether a tool was connected, neither its kind nor its name can change", async ({ page, orchard }) => {
  await orchard.open("connected-tools");
  const codex = page.getByRole("radiogroup", { name: "Tool" }).getByRole("radio", { name: "Codex" });
  await expect(codex).toBeEnabled();
  orchard.mock.loseAnswers = orchard.mock.loseNews = true;
  await page.getByRole("button", { name: "Allow reading" }).click();
  await expect(page.getByText("It is not known whether this connection was created.")).toBeVisible();
  await expect(codex).toBeDisabled();
  await expect(page.getByLabel("Name")).toBeDisabled();
  orchard.mock.loseAnswers = orchard.mock.loseNews = false;
  await page.getByRole("button", { name: "Allow reading" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  expect(orchard.mock.world.readers).toHaveLength(1);
});
