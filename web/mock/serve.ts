import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { framed, panelAt } from "./panel.ts";
import { Mock } from "./server.ts";

export const DIST = fileURLToPath(new URL("../dist", import.meta.url));
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" };

/** The policy the built page has to work under. */
export const POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' blob:", "media-src blob:", "connect-src 'self'", "manifest-src 'self'",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join("; ");

/** Serves a build with the strict policy, by default the page's, and the mock under /api. */
export async function serve(mock: Mock, dist = DIST): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => {
    if (!mock.up) return void req.socket.destroy();
    if (mock.silent) return;
    const path = new URL(req.url ?? "/", "http://orchard").pathname;
    if (path.startsWith("/panels/")) {
      const panel = panelAt(mock, path);
      return void (panel ? res.writeHead(200, panel.headers).end(panel.body) : res.writeHead(404).end());
    }
    const answer = path.startsWith("/api") ? mock.handle(req, res) : file(dist, path).then(([type, body]) => {
      if (type.startsWith("text/html")) body = Buffer.from(mock.build(body.toString()));
      res.writeHead(200, { "content-type": type, "content-security-policy": `${POLICY}; ${framed(req.headers.host ?? "")}`, "x-content-type-options": "nosniff" }).end(body);
    });
    answer.catch(() => res.headersSent ? res.destroy() : res.writeHead(404).end());
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  // The name the Host uses too, so nothing in the page can rely on another one.
  return { url: `http://orchard.localhost:${(server.address() as AddressInfo).port}/`, server };
}

async function file(dist: string, path: string): Promise<[string, Buffer]> {
  const name = path === "/" ? "index.html" : normalize(path);
  return [TYPES[extname(name)] ?? "application/octet-stream", await readFile(join(dist, name))];
}
