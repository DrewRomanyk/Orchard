// Guards nothing
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { KINDS } from "../../src/text/colors.ts";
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

/** The colors of the states, as chosen under Appearance. */
const other = block('[data-states="blue-orange"] {');
const STATES: Record<string, Map<string, Pair>> = { standard: meaning, "blue-orange": new Map([...meaning, ...other]) };

const linear = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Three;
type Three = [number, number, number];
const times = (matrix: Three[], [r, g, b]: Three) => matrix.map(([x, y, z]) => x * r + y * g + z * b) as Three;

/** How somebody sees a color who lacks one kind of cone: Machado, Oliveira and Fernandes 2009, at full strength. */
const EYES: Record<string, Three[]> = {
  usual: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};

/** How far apart two colors look, as 100 times their distance in OKLab. About 2 is the least one can see side by side. */
function apart(a: string, b: string, eyes: Three[]): number {
  const lab = (hex: string) => {
    const seen = times(eyes, linear(hex)).map((v) => Math.min(1, Math.max(0, v))) as Three;
    const cones = times([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], seen).map(Math.cbrt) as Three;
    return times([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]], cones);
  };
  const [one, two] = [lab(a), lab(b)];
  return 100 * Math.hypot(...one.map((v, i) => v - two[i]!));
}

function light(hex: string): number {
  const [r, g, b] = linear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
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

for (const [states, colorsOf] of Object.entries(STATES)) test(`every theme can be read as well as Orchard's own, with the ${states} colors for states`, () => {
  for (const [name, theme] of Object.entries(THEMES)) {
    for (const [i, scheme] of ["light", "dark"].entries()) {
      const at = (what: string, of = theme) => (of.get(what) ?? colorsOf.get(what))![i]!;
      const check = (front: string, back: string, least: number) => {
        const [here, before] = [contrast(at(front), at(back)), contrast(at(front, own), at(back, own))];
        assert.ok(here >= least && here >= before * 0.93, `${name}, ${scheme}: ${front} on ${back} has ${here.toFixed(2)}, Orchard's own ${before.toFixed(2)}`);
      };
      for (const back of SURFACES) {
        for (const front of TEXT) check(front, back, 4.5);
        for (const front of MARKS) check(front, back, 3);
      }
      for (const front of ["foreground", "muted-foreground", "primary", "needs"]) check(front, "accent", 4.5);
      // Their signs on the row one is on.
      for (const front of ["done", "working", "destructive"]) check(front, "accent", 3);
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

test("the colors of code can be read on every ground of a change, and none looks like the text of a state", () => {
  const code = [...meaning.keys()].filter((name) => name.startsWith("code-"));
  assert.deepEqual(code, KINDS.slice(1).map((kind) => `code-${kind}`), "each kind but the plain one has a color");
  for (const own of [other, ...Object.values(THEMES)]) assert.ok(![...own.keys()].some((name) => name.startsWith("code-")), "nothing gives them other colors");
  for (const [i, scheme] of ["light", "dark"].entries()) for (const name of code) {
    const color = meaning.get(name)![i]!;
    for (const [theme, its] of Object.entries(THEMES)) for (const ground of ["background", "popover", "muted", "accent"]) {
      const has = contrast(color, its.get(ground)![i]!);
      assert.ok(has >= 4.5, `${theme}, ${scheme}: ${name} on ${ground} has ${has.toFixed(2)}`);
    }
    for (const [states, its] of Object.entries(STATES)) for (const state of ["done", "destructive"]) {
      const has = contrast(color, its.get(`${state}-soft`)![i]!);
      assert.ok(has >= 4.5, `${states}, ${scheme}: ${name} on ${state}-soft has ${has.toFixed(2)}`);
    }
    for (const [states, its] of Object.entries(STATES)) for (const state of ["done", "destructive", "needs", "working"]) {
      const far = apart(color, its.get(state)![i]!, EYES.usual!);
      assert.ok(far >= 6, `${states}, ${scheme}: ${name} and ${state} are ${far.toFixed(1)} apart`);
    }
  }
});

test("the four states look different to everybody with blue and orange, and to most with the standard colors", () => {
  assert.deepEqual([...other.keys()].sort(), ["destructive", "destructive-soft", "done", "done-soft", "working", "working-soft"], "what needs the owner stays amber in both");
  const NAMES = ["done", "needs", "destructive", "working"];
  for (const [states, eyes, least] of [["standard", ["usual"], 8], ["blue-orange", Object.keys(EYES), 10]] as const) {
    for (const [i, scheme] of ["light", "dark"].entries()) for (const eye of eyes) for (const [n, a] of NAMES.entries()) for (const b of NAMES.slice(n + 1)) {
      const far = apart(STATES[states]!.get(a)![i]!, STATES[states]!.get(b)![i]!, EYES[eye]!);
      assert.ok(far >= least, `${states}, ${scheme}, ${eye}: ${a} and ${b} are ${far.toFixed(1)} apart`);
    }
  }
  // The calculation sees why there is a choice at all: one of these is hard to tell from the other.
  assert.ok(apart(meaning.get("done")![1], meaning.get("destructive")![1], EYES.deuteranopia!) < 4);
});

test("a bar of what is left is the same gray in every theme and can be seen in each of them, with the line across it", () => {
  const level = meaning.get("level")!;
  for (const own of [other, ...Object.values(THEMES)]) assert.ok(!own.has("level"), "nothing gives it another color");
  for (const [i, scheme] of ["light", "dark"].entries()) {
    const parts = [1, 3, 5].map((at) => parseInt(level[i]!.slice(at, at + 2), 16));
    assert.ok(Math.max(...parts) - Math.min(...parts) <= 10, `${scheme}: ${level[i]} is a color`);
    for (const [name, theme] of Object.entries(THEMES)) for (const what of ["muted", "background", "foreground"]) {
      const has = contrast(level[i]!, theme.get(what)![i]!);
      assert.ok(has >= 3, `${name}, ${scheme}: the bar on ${what} has ${has.toFixed(2)}`);
    }
  }
});

test("a screen takes every color from theme.css, so all of them follow the choice", () => {
  const src = new URL("../../src/", import.meta.url);
  const own = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx?$/.test(file) && /-\[(?:#|rgba?\(|hsla?\(|oklch\(|oklab\(|light-dark\()/i.test(readFileSync(new URL(file, src), "utf8"))).sort();
  // The signs of Orchard and of the companies whose agents it runs.
  assert.deepEqual(own, ["frame/Glyph.tsx", "talk/ToolSign.tsx", "text/Text.tsx"]);
  const old = readFileSync(new URL("styles.css", src), "utf8");
  for (const name of ["red", "blush"]) assert.match(old, new RegExp(`--${name}: var\\(--color-destructive`));
});

test("only the frame says what is amber, so no screen picks a color of its own for what needs the owner", () => {
  const src = new URL("../../src/", import.meta.url);
  const using = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => /\.(tsx?|css)$/.test(file) && /(?:-needs\b|#(?:a55400|ffbd6b|ffcb88)\b|ochre|amber-)/i.test(readFileSync(new URL(file, src), "utf8"))).sort();
  assert.deepEqual(using, ["components/card.tsx", "frame/Glyph.tsx", "frame/state.ts", "text/Text.tsx", "theme.css"]);
});
