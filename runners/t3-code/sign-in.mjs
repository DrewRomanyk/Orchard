// The owner runs this once. Orchard names the plugin's own folder in ORCHARD_PLUGIN_DATA.
//
// It asks the T3 Code of this computer to let Orchard in. T3 Code shows its own page, and the
// owner approves there. What comes back is kept in that folder and never printed.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";

import { isPrivate, Lasting } from "./notes.mjs";
import { Declined, installation, post, server, T3 } from "./t3.mjs";

const lasting = new Lasting();
if (!lasting.folder || !isPrivate(lasting.folder)) {
  throw new Error("ORCHARD_PLUGIN_DATA has to name the plugin's folder, closed to others.");
}

const { origin } = server(), here = installation(), resource = `${origin}/mcp`;
const secret = () => randomBytes(32).toString("base64url");
if (!here) throw new Error("T3 Code does not say which installation this is.");

async function ask(path, type, body) {
  const { status, text } = await post(path, { "content-type": type }, body);
  if (status < 200 || status > 299) throw new Error(`T3 Code answered ${path} with HTTP ${status}.`);
  return JSON.parse(text);
}

const listener = createServer().listen(0, "127.0.0.1");
await once(listener, "listening");
const redirect_uri = `http://127.0.0.1:${listener.address().port}/signed-in`;
const { client_id } = await ask("/oauth/mcp/register", "application/json",
  JSON.stringify({ client_name: "Orchard", redirect_uris: [redirect_uri] }));

const state = secret(), code_verifier = secret();
const code_challenge = createHash("sha256").update(code_verifier).digest("base64url");
const page = new URL("/oauth/mcp/authorize", origin);
page.search = new URLSearchParams({
  response_type: "code", client_id, redirect_uri, code_challenge, code_challenge_method: "S256",
  state, resource,
});
console.log(`Open this page, choose "Full access" and approve:\n\n${page}\n`);

/** Asks for changes to a thread and a project that do not exist. T3 Code looks first at what the
 * sign-in may do, so its answer tells that, and nothing changes. */
async function mayWork(token) {
  const t3 = new T3(token), nobody = randomUUID();
  for (const [tool, wanted] of [
    ["t3_thread_organize", { threadId: nobody, action: "archive" }],
    ["t3_mcp_server_update", { projectId: nobody, name: "orchard", server: null }],
  ]) {
    try {
      await t3.call(tool, wanted);
    } catch (error) {
      if (!(error instanceof Declined)) throw error;
      if (error.code === "capability_denied") return false;
    }
  }
  return true;
}

const [code, tell] = await new Promise((done, fail) => {
  setTimeout(() => fail(new Error("Nobody approved it within ten minutes.")), 600_000).unref();
  listener.on("request", (request, response) => {
    const { pathname, searchParams: said } = new URL(request.url, redirect_uri);
    // Any page in a browser can call this address. Only T3 Code knows the state.
    if (pathname !== "/signed-in" || said.get("state") !== state) {
      return response.writeHead(404).end();
    }
    // The page waits for the answer until it is known.
    return done([said.get("code"), (words) => new Promise((sent) => response.end(words, sent))]);
  });
});
try {
  if (!code) throw new Error("It was not approved.");
  const { access_token: token, expires_in: seconds } = await ask(
    "/oauth/mcp/token", "application/x-www-form-urlencoded", new URLSearchParams({
      grant_type: "authorization_code", code, redirect_uri, client_id, code_verifier, resource,
    }).toString(),
  );
  if (typeof token !== "string" || !token) throw new Error("T3 Code gave no sign-in.");
  if (!await mayWork(token)) {
    throw new Error('This sign-in may only read. Run this again and choose "Full access".');
  }
  lasting.allow({ token, installation: here });
  await tell("Orchard is signed in. You can close this page.");
  const days = Math.round(seconds / 86400);
  console.log(`Orchard is signed in${days ? ` for ${days} days` : ""}.`);
  process.exit();
} catch (error) {
  await tell(`Orchard is not signed in. ${error.message}`);
  console.error(`Orchard is not signed in. ${error.message}`);
  process.exit(1);
}
