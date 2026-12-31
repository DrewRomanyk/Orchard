import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config.ts";

/**
 * What a panel must not be able to do, in the two engines Orchard is opened in. WebKit is looked for
 * inside node_modules or in PLAYWRIGHT_BROWSERS_PATH, and `pnpm test:panel` puts it there.
 */
process.env.PLAYWRIGHT_BROWSERS_PATH ||= "0";

export default defineConfig({
  ...base,
  testDir: "tests/panel",
  // Elsewhere what Safari's engine needs can be missing.
  tag: "@mac",
  // No trace: with one, a loop without an end in the frame also stops the page.
  use: { locale: "en-GB", screenshot: "only-on-failure", trace: "off" },
  projects: [
    // Without Google Chrome the whole Chromium: its small one without a window gives a frame no process of its own.
    { name: "chrome", use: { channel: base.use?.channel ?? "chromium", viewport: { width: 1000, height: 700 } } },
    { name: "webkit", use: { ...devices["Desktop Safari"], viewport: { width: 1000, height: 700 } } },
    // The page around a panel, where Safari differs: whose tap it was, and who has the keyboard.
    { name: "webkit page", testDir: "tests/browser", testMatch: ["artifacts.spec.ts", "folds.spec.ts"], use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 800 } } },
  ],
});
