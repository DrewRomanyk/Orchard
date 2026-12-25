// Turns what the shared Omnigent keeps of a session into lines of Orchard's log. The shapes are from the
// source of Omnigent 0.27.0, harnesses/codex_native/forwarder.py and entities/conversation.py.
import { NO_BANG } from "./home.mjs";
import { isBlank, letters, LONGEST } from "./text.mjs";

// All that one item can bring fits into one answer.
export const MOST_LINES = 200;
const MOST_READ = 20_000, MOST_FILES = 50, MOST_OF_ONE = 60;
const REST = "The rest of this is only in Omnigent.";
// Of what a failed command printed, as in Orchard's own runner.
const LAST = 800;
// Both sign-ins have such tokens, and a run gets a new access while it works. The end is optional, so that
// no part of a long text is read again and again.
const TOKEN = /eyJ[\w-]*(\.[\w-]+\.[\w-]*)?/g;

/** Takes the sign-ins out of a text. Only as they are written, not in another form or in two parts. So it
 * comes before anything is cut. */
export const hider = (secrets) => (text) => {
  const left = secrets.reduce((all, one) => all.replaceAll(one, "[hidden]"), typeof text === "string" ? text : "");
  return left.replace(TOKEN, (all, end) => (end ? "[hidden]" : all));
};

/** For a run whose sign-in is no longer known, so nobody can find it in a text. */
export const hideAll = (text) => (typeof text === "string" && !isBlank(text)
  ? "[not shown, because Codex's sign-in on this computer changed during this run]" : "");

const json = (text) => {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
};

export const words = ({ content }) => (Array.isArray(content) ? content : [])
  .map((one) => one?.text).filter((one) => typeof one === "string").join("\n");

/** Whether a command with `!` was refused, by all that it printed. */
export const isRefused = ({ stdout }) => String(stdout).replace(/\n+/g, "\n") === `${NO_BANG}\n[exit code: 77]`;

const OF_THE_AGENT = [
  "function_call", "function_call_output", "native_tool", "reasoning", "error", "resource_event", "compaction",
];

// Codex names the source of each part of a message in its history, "user.text" for what somebody sent. These are
// its words for that, for a picture or sound that it replaced, and for a source that it does not know.
const NOT_OF_CODEX = /^(user|images|audio)\.|^[^.]*$/;

function isOfCodex(one) {
  if (one?.type !== "message") return typeof one?.type === "string" && one.role !== "user";
  if (one.role !== "user") return ["assistant", "developer", "system"].includes(one.role);
  const kinds = one.internal_chat_message_metadata_passthrough?.content_item_kinds;
  return Array.isArray(kinds) && kinds.length > 0 && kinds.length === one.content?.length
    && kinds.every((kind) => typeof kind === "string" && !NOT_OF_CODEX.test(kind));
}

/** Whether Codex shortened a conversation in which only Orchard wrote. A person can order that with /compact, but
 * says nothing with it. Codex keeps what was sent, the newest first. So if Orchard's message is still there as a
 * whole, everything after it is there, too. */
function isOnlyOrchards({ compacted_messages: kept }, message) {
  const sent = Array.isArray(kept) ? kept.filter((one) => !isOfCodex(one)) : [];
  return sent.length === 1 && sent[0]?.role === "user" && words(sent[0]) === message;
}

/** Who wrote it: a "person", "orchard" or the "agent". Null if that is not clear, and then nobody may say that no
 * person did. A command with `!` is of nobody if it was refused, or has no answer yet. */
export function authorOf(item, message) {
  const { type, kind, role, origin, is_meta: isMeta, user_authored: isWritten } = item;
  if (type === "slash_command") return "person";
  if (type === "terminal_command") {
    if (kind === "output") return isRefused(item) ? "nobody" : "person";
    return kind === "input" ? "nobody" : null;
  }
  // What was sent and is only in there can also be of Omnigent itself. So it is no yes, but never a no.
  if (type === "compaction" && !isOnlyOrchards(item, message)) return null;
  if (type !== "message") return OF_THE_AGENT.includes(type) && !role && !isWritten ? "agent" : null;
  if (role === "assistant") return isMeta || isWritten || origin ? null : "agent";
  if (role !== "user") return null;
  // Omnigent takes a message for one of Codex by its text alone, and a person can write the same.
  if (isMeta) return isWritten ? "person" : null;
  // A person can write the same words, too. So only one such message is Orchard's for sure.
  return words(item) === message ? "orchard" : "person";
}

const UNREFUSED = "Nothing shows that this command was refused. It could read both sign-ins in the room.";

// Omnigent writes the code behind the output, and sometimes a hint after that.
const FAILED = /\n?\[exit code: (-?\d+)\](?:\n\nOmnigent: [^\n]*)?$/;

/** Only that a command failed, because the command itself has its own line. */
function result({ output }, { hide }) {
  const [end, code] = FAILED.exec(output) ?? [];
  if (!end) return [];
  const said = letters(hide(output.slice(0, -end.length).trimEnd())).slice(-LAST).join("");
  return [["ran", `A command from before ended with code ${code}\n${said}`]];
}

function call({ name, arguments: its }, { folder, hide }) {
  const { command, changes, path } = json(its);
  const short = (one) => hide(one).replace(`${folder}/`, "");
  if (name === "turn_diff") return [];
  if (name === "shell" && command) return [["ran", hide(command)]];
  if (name === "view_image" && path) return [["ran", `Looked at ${short(path)}`]];
  if (name === "apply_patch" && Array.isArray(changes)) {
    const files = changes.map((one) => ["edited", short(one?.path)]), more = files.length - MOST_FILES;
    return more > 0 ? [...files.slice(0, MOST_FILES), ["edited", `And ${more} more files.`]] : files;
  }
  return [["ran", hide(name)]];
}

/** What it says and which kind that is, or nothing if it is no news for Orchard. */
function meaning(item, how) {
  const { hide, message } = how;
  switch (item.type) {
    case "message": {
      const text = words(item);
      if (item.role === "assistant") return [["said", hide(text)]];
      return item.is_meta || text === message ? [] : [["said", `Somebody wrote in Omnigent: ${hide(text)}`]];
    }
    case "slash_command": return [["said", `Somebody wrote in Omnigent: /${hide(item.name)} ${hide(item.arguments)}`]];
    case "function_call": return call(item, how);
    case "function_call_output": return result(item, how);
    case "terminal_command":
      if (item.kind === "output") return [isRefused(item) ? ["orchard", "It was refused."] : ["problem", UNREFUSED]];
      return [["problem", `Somebody ran a command with ! in Omnigent: ${hide(item.input)}`]];
    case "error": return [[item.level === "info" ? "orchard" : "problem", hide(item.message)]];
    case "compaction": return [["orchard", "Codex shortened the conversation, because it was long."]];
    default: return [];
  }
}

function parts([kind, text]) {
  const all = letters(text), whole = [];
  for (let at = 0; at < Math.min(all.length, MOST_READ); at += LONGEST) {
    whole.push(all.slice(at, at + LONGEST).join(""));
  }
  if (all.length > MOST_READ) whole.push(REST);
  return whole.filter((part) => !isBlank(part)).map((part) => ({ kind, text: part, sent: false }));
}

/** Never more than fit into any answer, or the log would stand still there. */
function whole(item, how) {
  const its = meaning(item, how).flatMap(parts);
  return its.length > MOST_OF_ONE ? [...its.slice(0, MOST_OF_ONE - 1), { ...its[0], text: REST }] : its;
}

/** One item is always the same lines, whatever stands around it. So a mark behind it says enough. `place` is
 * the last item whose lines still fit. */
export function take(items, room, how) {
  const lines = [];
  let place = null;
  for (const item of items) {
    const its = whole(item, how);
    if (lines.length + its.length > room) return { lines, place, isFull: true };
    lines.push(...its);
    place = item.id;
  }
  return { lines, place, isFull: false };
}
