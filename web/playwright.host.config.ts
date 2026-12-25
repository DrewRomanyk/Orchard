import { defineConfig } from "@playwright/test";
import base from "./playwright.config.ts";

/** The main path against the real Host, with a stand-in for the agent. Build both first. */
export default defineConfig({
  ...base,
  testDir: "tests/host",
  globalSetup: "./tests/host/prepared.ts",
  timeout: 60_000,
  expect: { timeout: 20_000 },
});
