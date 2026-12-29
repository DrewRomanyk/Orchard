import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";
import { WORKERS } from "./tests/slowed.ts";

const chrome = [
  "/Applications/Google Chrome.app",
  "/opt/google/chrome/chrome",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].some(existsSync);

// Without Chrome, a browser is looked for inside node_modules. Get it there with
// PLAYWRIGHT_BROWSERS_PATH=0 pnpm exec playwright install chromium
if (!chrome) process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";

export default defineConfig({
  testDir: "tests/browser",
  outputDir: "test-results",
  fullyParallel: true,
  ...(WORKERS && { workers: WORKERS }),
  forbidOnly: Boolean(process.env.CI),
  timeout: 20_000,
  expect: { timeout: 4_000 },
  reporter: "list",
  use: { ...(chrome ? { channel: "chrome" } : {}), locale: "en-GB", trace: "off", reuseContext: true },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
    { name: "phone", use: { viewport: { width: 360, height: 740 }, hasTouch: true }, testIgnore: "notices.spec.ts", // They look the same there.
      grepInvert: /a change during the tap \(keyboard\)/ }, // A key does the same there.
  ],
});
