// The colors of projects. What the owner chose is a hue to know a project by, and what is drawn of it can be
// seen on every theme, in light and in dark.

/** The same as `COLORS` in crates/core/src/identity.rs, with what they are called. A test compares them. */
export const COLORS = {
  "#4338ca": "Indigo", "#86198f": "Purple", "#0e7490": "Cyan", "#4d7c0f": "Olive", "#be185d": "Pink", "#7a4a2b": "Brown", "#52606d": "Slate", "#7c3aed": "Violet",
} as const;

export type Rgb = readonly [number, number, number];

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** What the tile is mixed with. */
const PAPER: Rgb = WHITE;
const NIGHT: Rgb = [18, 26, 23];

/** Enough for small text, which is more than a picture needs. */
export const ENOUGH = 4.5;

export const isColor = (text: string): boolean => /^#[\da-f]{6}$/i.test(text);

export const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb;
const hex = (color: Rgb) => "#" + color.map((one) => Math.round(one).toString(16).padStart(2, "0")).join("");
const mix = (a: Rgb, b: Rgb, ofB: number) => a.map((one, i) => one + (b[i]! - one) * ofB) as unknown as Rgb;

const luminance = (color: Rgb) => {
  const [r, g, b] = color.map((one) => (one / 255 <= .04045 ? one / 255 / 12.92 : ((one / 255 + .055) / 1.055) ** 2.4)) as [number, number, number];
  return .2126 * r + .7152 * g + .0722 * b;
};
export const contrast = (a: Rgb, b: Rgb): number => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (high + .05) / (low + .05);
};

/** The color itself where it can be seen on its tile, and otherwise as much nearer to black or white as that needs. */
function on(base: Rgb, towards: Rgb, color: Rgb) {
  const tile = mix(base, color, base === PAPER ? .13 : .24);
  for (let step = 0; ; step += .04) {
    const sign = mix(color, towards, Math.min(step, 1));
    if (step >= 1 || contrast(sign, tile) >= ENOUGH) return { sign: hex(sign), tile: hex(tile) };
  }
}

/** What of a color is drawn in light and in dark. The tile has a color of its own there, so the theme behind it does not matter. */
export function drawnIn(color: string): { light: { sign: string; tile: string }; dark: { sign: string; tile: string } } {
  const of = rgb(isColor(color) ? color : "#52606d");
  return { light: on(PAPER, BLACK, of), dark: on(NIGHT, WHITE, of) };
}

const ONE_EMOJI = new RegExp("^\\p{RGI_Emoji}$", "v");

/** Exactly one emoji, also of several code points. The Host decides, and adds the last sign where only that is missing. */
export function isEmoji(text: string): boolean {
  const typed = text.trim();
  return [typed, typed + "\uFE0F"].some((one) => ONE_EMOJI.test(one));
}

/** As the Host takes a key: in capitals, and nothing else than A to Z and digits. */
export const asKey = (typed: string): string => typed.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
export const isKey = (key: string): boolean => /^[A-Z][A-Z0-9]{1,3}$/.test(key);

/** Reads `RGW-14`, in capitals or not. */
export function taskName(text: string): { key: string; number: string } | undefined {
  const [, key, number] = /^([a-z][a-z0-9]{1,3})-([1-9]\d{0,8})$/i.exec(text.trim()) ?? [];
  return key === undefined ? undefined : { key: key.toUpperCase(), number: number! };
}
