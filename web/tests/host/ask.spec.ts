// Guards tap: a prompt starts the Lead that the page names
import { useRepository, sidebar, tapRow, takes, SEND } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

test("a new task is a prompt: the project's first Lead, its list for that message, and the owner's yes", async ({ page, orchard }) => {
  await orchard.open("projects/new");
  await useRepository(page);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.locator("h1")).toHaveText("Bells");

  await (await sidebar(page)).getByRole("button", { name: "New", exact: true }).click();
  await tapRow(page.getByRole("menuitem", { name: "Task" }));
  const wish = page.getByLabel("What should be done?");
  await wish.fill("Make the export fast again.");
  await expect(page.getByText("Bells has no Lead yet.")).toBeVisible();
  await takes(page, /^Stand-in/);
  await expect(wish).toHaveValue("Make the export fast again.");

  const list = { message: 1, why: "It is slow.", tasks: [{ key: "cache", title: "Cache the export", outcome: "It is fast.", workflow: "engineering/build-a-change", waits: [], design: { text: "# Cache it", accept: false } }, { key: "time", title: "Time the export", outcome: "Its time is known.", workflow: "engineering/build-a-change", waits: [{ onNew: "cache", why: "It times the cache." }], design: { text: "# Time it", accept: false } }] };
  orchard.script("lead", `call take_messages {}\ncall propose_tasks ${JSON.stringify(list)}\ncall reply_to_owner {"answers": 1, "text": "One task waits for you."}\ncall finish {"note": "Proposed one"}\nfinish\n`);
  await page.getByRole("button", { name: SEND }).click();
  // A phone has no room beside the page.
  const beside = test.info().project.name !== "phone";
  const lead = beside ? page.getByRole("complementary", { name: "The Lead" }) : page.getByRole("main");
  await expect(lead.getByText("Make the export fast again.").first()).toBeVisible();
  await expect(lead.getByText("One task waits for you.")).toBeVisible();
  await expect(page.locator("h1")).toHaveText(beside ? "Bells" : "The Lead of Bells");

  await lead.getByRole("link", { name: "Read its list of new tasks and decide" }).click();
  await expect(page).toHaveURL(/proposal\?message=1$/);
  await expect(page.getByText("For your message “Make the export fast again.”")).toBeVisible();
  // One of the two is left out, and the Host makes no task of it.
  await expect(page.getByRole("region", { name: "Cache the export", exact: true })).toContainText("“Time the export” waits for this one.");
  await page.getByRole("region", { name: "Time the export", exact: true }).getByRole("button", { name: "Leave it out" }).click();
  await page.getByRole("button", { name: "Accept 1 task", exact: true }).click();
  await expect(page.getByText("1 task of this list exists now, and you left out 1.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Time the export", exact: true }).getByRole("link")).toHaveCount(0);
  await page.getByRole("main").getByRole("link", { name: "Cache the export" }).first().click();
  await expect(page.locator("h1")).toHaveText("Cache the export");
  const [, taskId] = /#\/tasks\/([^/?]+)/.exec(page.url())!;

  // From that task to the Lead, which begins anew first. The Host refuses other words for the task than its own.
  if (beside) await page.getByRole("navigation", { name: "Where you are" }).getByRole("link", { name: /^Lead\b/ }).click();
  else {
    await page.getByRole("button", { name: "More about this task" }).click();
    await tapRow(page.getByRole("menuitem", { name: "Ask the Lead" }));
  }
  orchard.script("lead", `call take_messages {}\ncall reply_to_owner {"answers": 3, "text": "Yes, it is."}\ncall finish {"note": "Said so"}\nfinish\n`);
  await page.getByRole("button", { name: "Start fresh", exact: true }).click();
  await page.getByRole("dialog", { name: "Start fresh with a new Lead?" }).getByRole("button", { name: "Start fresh", exact: true }).click();
  await expect(lead.getByRole("group", { name: "A new Lead began" })).toBeVisible();
  await page.getByRole("textbox", { name: "Write to the Lead" }).fill("Is it needed?");
  await expect(lead.getByText("Task: Cache the export")).toBeVisible();
  await page.getByRole("button", { name: SEND }).click();
  const about = lead.getByRole("group", { name: "You" }).last().getByRole("link", { name: "Task BEL-1, Brief to approve: Cache the export", exact: true });
  await expect(about).toBeVisible();
  await expect(about).toHaveAttribute("href", new RegExp(`(#/tasks/|[?&]panel=task\\.)${taskId}$`));
  await expect(lead.getByText("Yes, it is.")).toBeVisible();
  await expect(lead.getByText("Make the export fast again.").first()).toBeVisible();
});
