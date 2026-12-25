// What Omnigent and other programs say is foreign. Here it is shortened, and nowhere else.
//
// The marked part is a copy. A repair in one has to reach the other, and scripts/check-repo.mjs
// fails if they differ.

// The same as ../t3-code/clean.mjs, from here
const BLANK = "\\u0000-\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f"
  + "\\u3000\\ufeff";
const NOT_BLANK = new RegExp(`[^${BLANK}]`), EDGES = new RegExp(`^[${BLANK}]+|[${BLANK}]+$`, "g");
export const LONGEST = 4000;

/** Whole characters, never half of one. */
export const letters = (text) => (typeof text === "string" ? [...text.toWellFormed()] : []);

export const isBlank = (text) => !NOT_BLANK.test(text);

/** At most so many characters, and null if nothing can be seen. */
export function cut(text, most = LONGEST) {
  const short = letters(text).slice(0, most).join("");
  return isBlank(short) ? null : short;
}

/** A name in one line, as the contract wants it, or null. */
export function label(text, most = 200) {
  const line = letters(text).slice(0, 4 * most).join("").replace(/[\u0000-\u001f]+/g, " ");
  const short = letters(line.replace(EDGES, "")).slice(0, most).join("").replace(EDGES, "");
  return short || null;
}
// to here
