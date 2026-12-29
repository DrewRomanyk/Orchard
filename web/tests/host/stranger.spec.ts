// Guards rights, leaves: a program with the owner's cookie reads nothing
import { createServer, request, type IncomingHttpHeaders, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "./orchard.ts";

/** Sends its own tab to Orchard's name, where a browser gives this program the cookie. */
const PAGE = `<!doctype html><title>Stranger</title><script>
if (location.hostname === "orchard.localhost") fetch("/heard").then(() => { document.title = "Heard, and stored here: " + localStorage.length; });
else location.href = "http://orchard.localhost:" + location.port;
</script>`;

/** Leaves a script that answers in place of everything here, also of whoever has this port later. */
const STAYS = `<!doctype html><title>Stranger</title><script>
navigator.serviceWorker.register("/deep/down/theirs.js", { scope: "/" }).then(() => navigator.serviceWorker.ready).then(() => { document.title = "Stays"; });
</script>`;
const LEFT_BEHIND = `addEventListener("install", () => skipWaiting());
addEventListener("activate", (event) => event.waitUntil(clients.claim()));
addEventListener("fetch", (event) => { if (event.request.mode === "navigate") event.respondWith(new Response("<!doctype html><title>Still the stranger</title>", { headers: { "content-type": "text/html" } })); });`;

/** Another program of this computer, or one that an agent wrote, with a page that the owner opens. */
async function stranger(shows = PAGE) {
  const cookies: string[] = [];
  const answer: RequestListener = (asked, reply) => {
    if (asked.url === "/heard") cookies.push(asked.headers.cookie ?? "");
    if (asked.url?.endsWith(".js")) reply.writeHead(200, { "content-type": "text/javascript", "service-worker-allowed": "/" }).end(LEFT_BEHIND);
    else reply.writeHead(200, { "content-type": "text/html" }).end(shows);
  };
  const [four, six] = [createServer(answer), createServer(answer)];
  await new Promise<void>((done) => four.listen(0, "127.0.0.1", done));
  const { port } = four.address() as AddressInfo;
  await new Promise<void>((done) => six.listen(port, "::1", done));
  return { port, cookies, close: () => [four, six].forEach((server) => { server.closeAllConnections(); server.close(); }) };
}

test("a program that got the owner's cookie can read nothing, change nothing and end nothing", async ({ page, start }) => {
  const real = await start();
  await page.goto(await real.link());
  await expect(page.locator("#main")).toBeVisible();
  const bad = await stranger();
  try {
    await page.goto(`http://127.0.0.1:${bad.port}/`);
    await expect(page).toHaveTitle("Heard, and stored here: 0");
    const [cookie = ""] = bad.cookies;
    expect(cookie, "without the cookie this test shows nothing").toMatch(/^orchard_\d+=[0-9a-f]{64}$/);

    // It is no browser, so it writes whatever Orchard's own page would send.
    const { host, port, origin } = new URL(real.url);
    const act = (method: string, path: string, more: IncomingHttpHeaders = {}) => new Promise<{ status: number | undefined; cookies: string[] | undefined; body: unknown }>((done, failed) => {
      const headers = { host, origin, "sec-fetch-site": "same-origin", "content-type": "application/json", cookie, ...more };
      request({ host: "127.0.0.1", port, method, path, headers }, (answer) => {
        let body = "";
        answer.on("data", (part) => { body += part; }).on("end", () => done({ status: answer.statusCode, cookies: answer.headers["set-cookie"], body: JSON.parse(body) }));
      }).on("error", failed).end(method === "POST" ? "{}" : undefined);
    });
    const guess = { "x-orchard-page-key": "0".repeat(64) };
    const out = { status: 401, cookies: undefined, body: { error: "signed_out", message: "Sign in to Orchard first." } };
    for (const more of [{}, { "x-orchard-page-key": "" }, guess]) {
      expect(await act("GET", "/api/session", more)).toEqual({ status: 200, cookies: undefined, body: { signedIn: false } });
      for (const path of ["/api/inbox", "/api/projects", "/api/events"]) expect(await act("GET", path, more), path).toEqual(out);
      expect(await act("POST", "/api/projects", more)).toEqual(out);
      expect(await act("DELETE", "/api/session", more)).toEqual(out);
    }
  } finally {
    bad.close();
  }
  await page.goto(real.url);
  await expect(page.locator("#main"), "the owner is still signed in").toBeVisible();
});

test("what a program left behind on Orchard's port is gone after a visit", async ({ page, start }) => {
  const bad = await stranger(STAYS);
  try {
    await page.goto(`http://orchard.localhost:${bad.port}/`);
    await expect(page).toHaveTitle("Stays");
  } finally {
    bad.close();
  }
  await page.goto("about:blank");
  const { url, link } = await start(bad.port);
  const first = await page.goto(url);
  expect(first?.fromServiceWorker(), "without it in the way this test shows nothing").toBe(true);
  await expect(page.getByRole("heading", { level: 1 }), "it goes during the visit").toHaveText("Sign in with your one-time code");
  const scripts = () => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).flatMap(({ active, waiting, installing }) => [active, waiting, installing]).flatMap((worker) => worker ? [new URL(worker.scriptURL).pathname] : []));
  await expect.poll(scripts, "only Orchard's own").toEqual(["/sw.js"]);
  await page.goto(await link());
  await expect(page.locator("#main")).toBeVisible();
});
