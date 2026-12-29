import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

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
  forbidOnly: Boolean(process.env.CI),
  timeout: 20_000,
  expect: { timeout: 4_000 },
  reporter: "list",
  use: { ...(chrome ? { channel: "chrome" } : {}), locale: "en-GB", trace: "off", reuseContext: true },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 1800 }, reuseContext: false } },
    { name: "phone", use: { ...devices["Desktop Safari"], channel: undefined, viewport: { width: 1280, height: 1800 }, reuseContext: false } },
  ],
});
