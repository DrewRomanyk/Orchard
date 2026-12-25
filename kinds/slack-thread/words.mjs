// Between plain text and the way in which Slack writes a message.
const SIGNS = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
const BACK = Object.fromEntries(Object.entries(SIGNS).map(([sign, code]) => [code, sign]));
const unescaped = (text) => text.replace(/&(?:amp|lt|gt);/g, (code) => BACK[code]);

/** Text stays text: nothing in it becomes a mention or the name of a link. */
export const written = (text) => text.replaceAll("\r\n", "\n").replace(/[&<>]/g, (sign) => SIGNS[sign]);

const CALL = /(?<![\p{L}\p{N}_.@-])@(here|channel|everyone)(?![\p{L}\p{N}_-])/gu;
/** With the words that call everybody. Only here they are more than signs. */
export const calling = (text) => written(text).replace(CALL, "<!$1>");

/** Whether somebody could read it as a call to everybody or to a group, in whatever letters. */
export function calls(text) {
  const seen = text.normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "").toLowerCase();
  return /(?<![\p{L}\p{N}_.-])@\s*(here|channel|everyone|group)(?![\p{L}\p{N}_-])|<!\s*(here|channel|everyone|group|subteam)/u.test(seen);
}
export const callsEverybody = (text) => text.search(CALL) >= 0;

const bare = (url) => url.replace(/^(https?:\/\/|mailto:|tel:)/i, "").replace(/\/$/, "");

/** What a person reads there. `nameOf` knows the people. What others typed cannot look like Slack's own marks, because Slack writes their < as &lt; */
export function plain(text, nameOf) {
  return unescaped(text.replace(/<([^<>]*)>/g, (_, mark) => {
    const [, what, label] = mark.match(/^([^|]*)\|?([^]*)$/);
    const [first, rest] = [what[0], what.slice(1)];
    if (first === "@") return `@${nameOf(rest)}`;
    if (first === "#") return `#${label || rest}`;
    if (first !== "!") return !label || bare(label) === bare(what) ? label || what : `${label} (${what})`;
    const [command, group] = rest.split("^");
    if (command === "subteam") return label ? `@${label.replace(/^@/, "")}` : `@${group}`;
    return ["here", "channel", "everyone"].includes(command) ? `@${command}` : label || `(${command})`;
  }));
}
/** The people that a text mentions. */
export const mentioned = (text) => [...text.matchAll(/<@([A-Z0-9]+)/g)].map(([, id]) => id);

/** Slack gives 🍳 back as `:fried_egg:`. So an answer of Orchard's own carries its signs along, one after the other. */
const EMOJI = /:[\p{L}\p{N}_+'\-]+:(?::skin-tone-[2-6]:)?|\p{RGI_Emoji}|\p{Extended_Pictographic}/gv;
export const signsOf = (text) => text.match(EMOJI)?.join(" ") ?? "";
export function withSigns(text, signs) {
  const all = signs.split(" ");
  return text.match(EMOJI)?.length === all.length ? text.replace(EMOJI, () => all.shift()) : text;
}

const NAMES = { "👍": "+1", "👎": "-1", "👀": "eyes", "✅": "white_check_mark", "❌": "x", "🎉": "tada", "❤": "heart", "🙏": "pray", "🙌": "raised_hands", "👏": "clap", "👋": "wave", "🚀": "rocket", "🔥": "fire", "💯": "100", "😄": "smile", "😂": "joy", "🤔": "thinking_face", "➕": "heavy_plus_sign", "⚠": "warning", "👌": "ok_hand", "💪": "muscle" };
const SAME = { thumbsup: "+1", thumbsdown: "-1" };
/** The name of an emoji in Slack, or nothing. Slack has one for each, but its documentation has no list. */
export function emojiName(text) {
  const said = text.trim();
  const tone = said.match(/[\u{1F3FB}-\u{1F3FF}]/u)?.[0];
  const sign = NAMES[said.replace(/[\u{1F3FB}-\u{1F3FF}\uFE0F]/gu, "")];
  if (sign) return tone ? `${sign}::skin-tone-${tone.codePointAt(0) - 0x1F3FB + 2}` : sign;
  const [, name, skin = ""] = said.toLowerCase().match(/^:?([\p{L}\p{N}_+'-]+)(::skin-tone-[2-6])?:?$/u) ?? [];
  return name && (SAME[name] ?? name) + skin;
}

/** One line, because a name can hold what Orchard refuses in a place. */
export function short(text, most = 100) {
  const line = String(text).replace(/[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\s]+/gu, " ").trim();
  return line.length > most ? `${line.slice(0, most - 1)}…` : line;
}
