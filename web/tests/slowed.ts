import { availableParallelism } from "node:os";
import type { Page } from "@playwright/test";

/** How many times slower a page is. Only the search at night asks for that, see scripts/github/night.mjs, and never a check. */
export const SLOWER = Number(process.env.ORCHARD_SLOWED ?? 1);
/** More tests at once than there are processors, or as many as Playwright takes by itself. */
export const WORKERS = SLOWER > 1 ? availableParallelism() + 2 : undefined;

/** Before anything else happens in the page, because a session of the developer tools marks it as changed. */
export async function slowed(page: Page): Promise<void> {
  if (SLOWER > 1) await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: SLOWER });
}
