import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config.ts";
export default defineConfig({ ...base, timeout: 60_000, use: { locale: "en-GB", trace: "off" }, projects: [{ name: "webkit page", use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 800 } } }] });
