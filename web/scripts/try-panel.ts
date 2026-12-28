// `pnpm test:panel` tries what a panel must not be able to do, in Chrome's engine and in Safari's.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** In words that `scripts/check.mjs` finds, so that its list of what was left out has it too. */
const NOT_TRIED = "Not tried: ";

/**
 * Which tests can run here. Without the libraries that WebKit needs from the system it does not start, and
 * then only its tests are left out. One that starts and fails has failed. A Mac always has them.
 */
export async function here(platform: string, start: () => Promise<{ close: () => Promise<void> }>): Promise<{ args: string[]; leftOut?: string }> {
  let browser;
  try {
    browser = await start();
  } catch (error) {
    if (platform === "darwin") throw error;
    const lines = String((error as Error).message).split("\n").map((line) => line.replace(/[╔═╗║╚╝]/g, "").trim());
    const why = lines.find((line) => /missing|cannot open|not found|no such/i.test(line)) ?? lines.find(Boolean) ?? "it gave no reason";
    return {
      // In one word, or Playwright takes the names of files behind it for projects too.
      args: ["--project=chrome"],
      leftOut: `${NOT_TRIED}Safari's engine, because WebKit does not start on this computer: ${why} To get what it needs, with the rights of root: mise exec -- pnpm --dir web exec playwright install-deps webkit`,
    };
  }
  await browser.close();
  return { args: [] };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Whoever has a place for browsers already, such as a joint check, keeps it.
  process.env.PLAYWRIGHT_BROWSERS_PATH ||= "0";
  const cwd = fileURLToPath(new URL("../", import.meta.url));
  const run = (file: string, ...args: string[]) => execFileSync(process.execPath, [file, ...args], { cwd, stdio: "inherit" });
  const playwright = "node_modules/@playwright/test/cli.js";
  const { default: config } = await import("../playwright.panel.config.ts");
  const chrome = config.projects?.find(({ name }) => name === "chrome")?.use?.channel === "chrome";
  try {
    run(playwright, "install", "webkit", ...(chrome ? [] : ["chromium"]));
    const { webkit } = await import("@playwright/test");
    const { args, leftOut } = await here(process.platform, () => webkit.launch());
    if (!process.env.ORCHARD_PAGE_IS_BUILT) run("node_modules/vite/bin/vite.js", "build");
    try {
      run(playwright, "test", "--config", "playwright.panel.config.ts", ...args, ...process.argv.slice(2));
    } finally {
      if (leftOut) console.log(`\n${leftOut}`);
    }
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = (error as { status?: number }).status || 1;
  }
}
