// Tells whether a label says that nobody should merge a pull request, and who set it.

/** What a query has to ask for. A list that is cut off says so in `totalCount`. */
export const LABELS = `labels(first: 100) { totalCount nodes { name } }
  labeled: timelineItems(itemTypes: [LABELED_EVENT], last: 100) { nodes { ... on LabeledEvent { label { name } actor { login } } } }`;

/** `Do-Not-Merge`, `do_not_merge` and `DoNotMerge` are the same words. */
const words = (text) => text.replace(/['’]/g, "").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Only whole words that stand side by side, so `threshold` is no hold. */
const says = (label, wanted) => ` ${words(label).join(" ")} `.includes(` ${wanted} `);

/** `on` is null if GitHub does not show every label. That is never a "no". */
export function heldBy(pr, hidden, settings) {
  const wanted = settings.hold_labels.split(",").map((one) => words(one).join(" ")).filter(Boolean);
  const shown = (pr.labels?.nodes ?? []).filter(Boolean).map(({ name }) => name);
  const holds = shown.filter((name) => wanted.some((one) => says(name, one)));
  if (holds.length) {
    const events = (pr.labeled?.nodes ?? []).filter(Boolean);
    const who = (name) => events.findLast(({ label }) => label?.name === name)?.actor?.login;
    return { on: true, by: holds.map((name) => `the label “${name}”, ${who(name) ? `set by ${who(name)}` : "and GitHub does not say who set it"}`).join("; ").slice(0, 2000) };
  }
  const whole = !hidden.has("labels") && pr.labels && shown.length === pr.labels.totalCount;
  return { on: whole ? false : null, by: null };
}
