import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config.ts";

/**
 * What a panel must not be able to do, in the two engines Orchard is opened in. WebKit is looked for
 * inside node_modules: PLAYWRIGHT_BROWSERS_PATH=0 pnpm exec playwright install webkit
 */
process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";

export default defineConfig({
  ...base,
  testDir: "tests/panel",
  use: { locale: "en-GB", trace: "off" },
  projects: [
    { name: "chrome", use: { ...(base.use?.channel ? { channel: base.use.channel } : {}), viewport: { width: 1000, height: 700 } } },
    { name: "webkit", use: { ...devices["Desktop Safari"], viewport: { width: 1000, height: 700 } } },
  ],
});
