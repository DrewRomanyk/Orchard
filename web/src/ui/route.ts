import { useSyncExternalStore } from "react";

// Addresses live after the "#", so the Host only has to serve one page.

export interface Route {
  path: string[];
  params: URLSearchParams;
}

export type Params = Record<string, string | number | undefined>;

export function href(path: string[], params: Params = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined) query.set(key, String(value));
  const tail = query.toString();
  return "#/" + path.map(encodeURIComponent).join("/") + (tail ? "?" + tail : "");
}

export function parse(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?", 2);
  const parts = path.split("/").filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });
  return { path: parts, params: new URLSearchParams(query) };
}

const listeners = new Set<() => void>();
let current = { hash: "", route: parse("") };

function snapshot(): Route {
  if (current.hash !== location.hash) current = { hash: location.hash, route: parse(location.hash) };
  return current.route;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  addEventListener("popstate", listener);
  addEventListener("hashchange", listener);
  return () => {
    listeners.delete(listener);
    removeEventListener("popstate", listener);
    removeEventListener("hashchange", listener);
  };
}

export const useRoute = () => useSyncExternalStore(subscribe, snapshot);

/** `opened` marks a step that Back should undo, such as opening the inspector on a phone. */
export function go(to: string, how: { replace?: boolean; opened?: boolean } = {}): void {
  const opened = how.opened ?? (how.replace ? (history.state as { opened?: boolean } | null)?.opened : false);
  history[how.replace ? "replaceState" : "pushState"]({ opened }, "", to);
  for (const listener of listeners) listener();
}

/** Undoes an opening step, or goes to `otherwise` if this page was reached by a link. */
export function back(otherwise: string): void {
  if ((history.state as { opened?: boolean } | null)?.opened) history.back();
  else go(otherwise, { replace: true });
}

/** A one-time code in the address is taken out before anything else can see it. */
export function takeCode(): string | undefined {
  const code = /^#code=(.+)$/.exec(location.hash)?.[1];
  if (code === undefined) return undefined;
  history.replaceState(null, "", location.pathname + location.search);
  try {
    return decodeURIComponent(code);
  } catch {
    return code;
  }
}
