// How the page looks, as the owner chose it in this browser. The build also makes a script of its own of
// this file (scripts/look.ts), which runs before anything is drawn. So it imports nothing.

export const KEY = "orchard.settings";

/** Every choice there is, besides the system's and Orchard's own. theme.css has what each changes. */
export const LOOKS = { scheme: ["light", "dark"], theme: ["lake", "stone", "paper", "ink", "dusk", "plum"], states: ["blue-orange"], text: ["small", "large"], motion: ["reduce"], sidebar: ["folded"] } as const;

export type Look = { -readonly [Name in keyof typeof LOOKS]?: (typeof LOOKS)[Name][number] };

const NAMES = Object.keys(LOOKS) as (keyof Look)[];

/** What is kept may be from another version, or changed by hand. Then it can be anything. */
export function parse(text: string | null): Record<string, unknown> {
  try {
    return Object(JSON.parse(text ?? "{}"));
  } catch {
    return {};
  }
}

/** A browser can refuse to keep anything. */
export function kept(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export const knownLook = (all: Record<string, unknown>): Look =>
  Object.fromEntries(NAMES.filter((name) => (LOOKS[name] as readonly unknown[]).includes(all[name])).map((name) => [name, all[name]]));

export function wear(look: Look): void {
  for (const name of NAMES) {
    if (look[name]) document.documentElement.dataset[name] = look[name];
    else delete document.documentElement.dataset[name];
  }
}
