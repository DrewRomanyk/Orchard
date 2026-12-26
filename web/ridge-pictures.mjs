// Temporary: pictures of a running demo. node ridge-pictures.mjs <link> <folder>
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";
const [link, folder] = process.argv.slice(2);
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
await page.goto(link);
await page.locator("#main").waitFor();
const base = link.split("#")[0];
await page.waitForTimeout(1500);
const main = page.locator("#main");
const hrefs = async () => main.getByRole("link").evaluateAll((all) => all.map((one) => [one.textContent.trim().slice(0, 80), one.getAttribute("href")]));
const go = async (at) => { await page.goto(`${base}${at}`); await page.waitForTimeout(1200); };
const pages = { "needs-you": "#/needs-you", projects: "#/projects", accounts: "#/accounts", threads: "#/threads" };
await go("#/projects");
for (const [text, href] of await hrefs()) if (/^ridgeline-(web|payments)$/.test(text)) {
  pages[text] = href;
  await go(href);
  for (const [name, at] of await hrefs()) {
    const short = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40);
    if (/^#\/(tasks|initiatives|projects\/[^/]+\/(lead|initiatives))/.test(at) && !Object.values(pages).includes(at)) pages[short] = at;
  }
  await go("#/projects");
}
await go("#/threads");
for (const [, at] of await hrefs()) if (/^#\/threads\/(?!new)/.test(at)) pages.thread = at;
console.log(pages);
for (const [size, width, height] of [["desktop", 1440, 900], ["phone", 390, 844]]) {
  await page.setViewportSize({ width, height });
  for (const [name, at] of Object.entries(pages)) { await go(at); await page.screenshot({ path: `${folder}/${name}-${size}.png`, fullPage: true }); }
}
await browser.close();
