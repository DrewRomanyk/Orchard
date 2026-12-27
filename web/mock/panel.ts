import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pageAt } from "./proof.ts";
import type { Mock } from "./server.ts";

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

/** The page of an entry's kind, or one that a worker attached. */
export function panelAt({ artifacts }: Mock, address: string): ReturnType<typeof asPanel> | undefined {
  const page = pageAt(address);
  return page === undefined ? artifacts.panel(address) : asPanel(page);
}

/** What the page may frame, next to its own policy: panels of the same Host, and nothing else. */
export const framed = (host: string) => `frame-src ${host}/panels/`;
