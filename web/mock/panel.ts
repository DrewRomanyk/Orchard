import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const host = (name: string) => readFileSync(new URL(`../../crates/host/src/panel/${name}`, import.meta.url), "utf8");
const POLICY = host("policy.txt").trim().replaceAll("\n", " ");
const FIRST = host("first.js");

const allowed = (script: string) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`;

/**
 * A panel's file as the Host sends it: with Orchard's own lines before it, and only the scripts that
 * stand in the file may run. So what somebody wrote into its data never does.
 */
export function asPanel(file: string): { headers: Record<string, string>; body: string } {
  const scripts = [FIRST, ...[...file.matchAll(/<script[^>]*>([^]*?)<\/script\s*>/gi)].map((each) => each[1] ?? "")];
  return {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": POLICY.replace("{scripts}", [...new Set(scripts.map(allowed))].join(" ")),
      // Chrome opens no connection at all with it: no WebRTC, and no look at where a link would lead.
      "connection-allowlist": "()",
      "x-dns-prefetch-control": "off",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    },
    body: `<!doctype html><meta charset="utf-8"><script>${FIRST}</script>\n${file}`,
  };
}

/** What the page may frame, next to its own policy: panels of the same Host, and nothing else. */
export const framed = (host: string) => `frame-src ${host}/panels/`;
