import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { LOOKS } from "../../src/ui/look.ts";

const css = readFileSync(new URL("../../src/theme.css", import.meta.url), "utf8");
type Pair = [light: string, dark: string];
const colors = (text: string) => new Map([...text.matchAll(/--(?:color-)?([\w-]+): (?:light-dark\((#\w{6}), (#\w{6})\)|(#\w{6}))/g)].map(([, name, light, dark, both]) => [name!, [light ?? both!, dark ?? both!] as Pair]));
const block = (start: string) => {
  const from = css.indexOf(start);
  assert.notEqual(from, -1, `missing ${start}`);
  return colors(css.slice(from, css.indexOf("}", from)));
};

const meaning = block("@theme {");
const own = block(":root, [data-theme] {");
const THEMES: Record<string, Map<string, Pair>> = {
  orchard: own,
  ...Object.fromEntries(LOOKS.theme.map((name) => [name, block(`[data-theme="${name}"] {`)])),
};

function light(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [more, less] = [light(a), light(b)].sort((x, y) => y - x);
  return (more! + 0.05) / (less! + 0.05);
}

const SURFACES = ["background", "muted", "popover", "hover"];
const TEXT = ["foreground", "muted-foreground", "primary", "needs", "working", "done", "destructive"];
const MARKS = ["input"];

test("every theme has all colors, distinct grounds, and tints every surface and line", () => {
  assert.equal(own.size, 11);
  const declared = [...css.matchAll(/\[data-theme="([^"]+)"\]\s*\{/g)].map(([, name]) => name!);
  assert.deepEqual(declared, [...LOOKS.theme], "theme.css and look.ts must list the same themes");
  for (const [name, theme] of Object.entries(THEMES)) {
    assert.deepEqual([...theme.keys()], [...own.keys()], name);
    if (theme === own) continue;
    for (const what of ["background", "muted", "hover", "border", "accent", "primary"]) for (const i of [0, 1] as const) assert.notEqual(theme.get(what)![i], own.get(what)![i], `${name} ${what}`);
  }
  for (const i of [0, 1] as const) {
    const grounds = Object.values(THEMES).map((theme) => theme.get("background")![i]);
    assert.equal(new Set(grounds).size, grounds.length, `every theme keeps a distinct ${i === 0 ? "light" : "dark"} background`);
  }
});

test("every theme can be read as well as Orchard's own", () => {
  for (const [name, theme] of Object.entries(THEMES)) {
    for (const [i, scheme] of ["light", "dark"].entries()) {
      const at = (what: string, of = theme) => (of.get(what) ?? meaning.get(what))![i]!;
      const check = (front: string, back: string, least: number) => {
        const [here, before] = [contrast(at(front), at(back)), contrast(at(front, own), at(back, own))];
        assert.ok(here >= least && here >= before * 0.93, `${name}, ${scheme}: ${front} on ${back} has ${here.toFixed(2)}, Orchard's own ${before.toFixed(2)}`);
      };
      for (const back of SURFACES) {
        for (const front of TEXT) check(front, back, 4.5);
        for (const front of MARKS) check(front, back, 3);
      }
      for (const front of ["foreground", "muted-foreground", "primary", "needs"]) check(front, "accent", 4.5);
      // The edge of a button one points at.
      check("input", "accent", 3);
      for (const what of ["done", "destructive", "working", "needs"]) for (const front of [what, "foreground"]) check(front, `${what}-soft`, 4.5);
      check("primary-foreground", "primary", 4.5);
      check("needs-foreground", "needs-fill", 4.5);
      check("foreground", "border", 4.5);
      check("border", "background", 1.3);
    }
  }
});

test("only the frame says what is amber, so no screen picks a color of its own for what needs the owner", () => {
  const src = new URL("../../src/", import.meta.url);
  const using = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => /\.(tsx?|css)$/.test(file) && /(?:-needs\b|#(?:a55400|ffbd6b|ffcb88)\b|ochre|amber-)/i.test(readFileSync(new URL(file, src), "utf8"))).sort();
  assert.deepEqual(using, ["components/card.tsx", "frame/Glyph.tsx", "frame/state.ts", "text/Text.tsx", "theme.css"]);
});
