// The owner runs this once: node sign-in.mjs --lasting <folder>
//
// It asks the T3 Code of this computer to let Orchard in. T3 Code shows its own page, and the
// owner approves there. What comes back is kept in the plugin's lasting folder and never printed.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { parseArgs } from "node:util";

import { Lasting } from "./notes.mjs";
import { installation, server } from "./t3.mjs";

const { values: { lasting } } = parseArgs({ options: { lasting: { type: "string" } } });
if (!lasting) throw new Error("Name the folder: node sign-in.mjs --lasting <folder>");

const { origin } = server(), here = installation(), resource = `${origin}/mcp`;
const secret = () => randomBytes(32).toString("base64url");

async function post(path, headers, body) {
  const answer = await fetch(origin + path, { method: "POST", headers, body, redirect: "error" });
  if (!answer.ok) throw new Error(`T3 Code answered ${path} with HTTP ${answer.status}.`);
  return answer.json();
}

const listener = createServer().listen(0, "127.0.0.1");
await once(listener, "listening");
const redirect_uri = `http://127.0.0.1:${listener.address().port}/signed-in`;
const { client_id } = await post("/oauth/mcp/register", { "content-type": "application/json" },
  JSON.stringify({ client_name: "Orchard", redirect_uris: [redirect_uri] }));

const state = secret(), code_verifier = secret();
const code_challenge = createHash("sha256").update(code_verifier).digest("base64url");
const page = new URL("/oauth/mcp/authorize", origin);
page.search = new URLSearchParams({
  response_type: "code", client_id, redirect_uri, code_challenge, code_challenge_method: "S256",
  state, resource,
});
console.log(`Open this page, choose "Full access" and approve:\n\n${page}\n`);

const code = await new Promise((done, fail) => {
  setTimeout(() => fail(new Error("Nobody approved it within ten minutes.")), 600_000).unref();
  listener.on("request", (request, response) => {
    const { pathname, searchParams: said } = new URL(request.url, redirect_uri);
    // Any page in a browser can call this address. Only T3 Code knows the state.
    if (pathname !== "/signed-in" || said.get("state") !== state) {
      return response.writeHead(404).end();
    }
    const given = said.get("code");
    response.end(given ? "Orchard is signed in. You can close this page." : "Not approved.");
    return given ? done(given) : fail(new Error("It was not approved."));
  });
});
const told = await post("/oauth/mcp/token", {}, new URLSearchParams({
  grant_type: "authorization_code", code, redirect_uri, client_id, code_verifier, resource,
}));
new Lasting(lasting).allow({ token: told.access_token, installation: here });
const days = Math.round(told.expires_in / 86400);
console.log(`Orchard is signed in for ${days} days.`);
process.exit();
