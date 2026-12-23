// The browser runs this beside the page and asks it for the page. It answers one thing itself: a sentence
// when the Host does not answer. It keeps nothing, so whatever the owner sees comes from the Host that runs
// now. To be rid of it, let window.ts call `unregister`: the page that says so always arrives.

/** After a computer slept, a connection to another one can stay open and silent. */
const PATIENCE = 10_000;

const STYLE = "body{max-width:32rem;margin:20vh auto;padding:0 1rem;font:16px/1.5 system-ui,sans-serif}";
const AGAIN = "setTimeout(() => location.reload(), 5000)";
const AWAY = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Orchard is not answering</title>
<style>${STYLE}</style>
<h1>Orchard is not answering</h1>
<p>Start it, or connect again to the computer it runs on. This page keeps trying and opens by itself.</p>
<script>${AGAIN}</script>
</html>`;

const away = () => new Response(AWAY, {
  status: 503,
  headers: {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": "default-src 'none'; script-src 'sha256-/s8PeFP0xcA55MQ3GhR7e/7u3zviehvuXTQrzVX302o='; style-src 'sha256-gf2ySBLlQHcTf3F2qo8ZFLriLt5hiaxubkSy8CMer3g='; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  },
});

const silence = () => new Promise((_, give) => setTimeout(give, PATIENCE));

addEventListener("install", () => skipWaiting());
addEventListener("activate", (event) => event.waitUntil(clients.claim()));
addEventListener("fetch", (event) => {
  if (event.request.mode === "navigate") event.respondWith(Promise.race([fetch(event.request), silence()]).catch(away));
});
