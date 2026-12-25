// Turns what the shared Omnigent keeps of a session into lines of Orchard's log. The shapes are from the
// source of Omnigent 0.27.0, harnesses/codex_native/forwarder.py and entities/conversation.py.
import { NO_BANG } from "./home.mjs";
import { isBlank, letters, LONGEST } from "./text.mjs";

// All that one item can bring fits into one answer.
export const MOST_LINES = 200;
const MOST_READ = 20_000, MOST_FILES = 50;
// Of what a failed command printed, as in Orchard's own runner.
const LAST = 800;
// Both sign-ins have such tokens, and a run gets a new access while it works.
const TOKEN = /eyJ[\w-]*\.[\w-]+\.[\w-]*/g;

/** Takes the sign-ins out of a text. Only as they are written, not in another form or in two parts. So it
 * comes before anything is cut. */
export const hider = (secrets) => (text) =>
  secrets.reduce((left, one) => left.replaceAll(one, "[hidden]"), String(text ?? "")).replace(TOKEN, "[hidden]");

const json = (text) => {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
};

const words = ({ content }) => (Array.isArray(content) ? content : [])
  .map((one) => one?.text).filter((one) => typeof one === "string").join("\n");

/** Whether a command with `!` was refused, by all that it printed. */
export const isRefused = ({ stdout }) => String(stdout).replace(/\n+/g, "\n") === `${NO_BANG}\n[exit code: 77]`;

const UNREFUSED = "Nothing shows that this command was refused. It could read both sign-ins in the room.";
const isAsked = ({ type, kind }) => type === "terminal_command" && kind === "input";
const isAnswer = ({ type, kind }) => type === "terminal_command" && kind === "output";

// Omnigent writes the code behind the output, and sometimes a hint after that.
const FAILED = /\n?\[exit code: (-?\d+)\](?:\n\nOmnigent: [^\n]*)?$/;

/** A command, with the end of its output if it failed. */
function ran(command, output, hide) {
  const [end, code] = FAILED.exec(output) ?? [];
  if (!end) return hide(command);
  const said = hide(output.slice(0, -end.length).trimEnd());
  return `${hide(command)}\nEnded with code ${code}\n${letters(said).slice(-LAST).join("")}`;
}

function call({ name, arguments: its }, output, { folder, hide }) {
  const { command, changes, path } = json(its);
  const short = (one) => hide(String(one).replace(`${folder}/`, ""));
  if (name === "turn_diff") return [];
  if (name === "shell" && command) return [["ran", ran(command, String(output ?? ""), hide)]];
  if (name === "view_image" && path) return [["ran", `Looked at ${short(path)}`]];
  if (name === "apply_patch" && Array.isArray(changes)) {
    const files = changes.map((one) => ["edited", short(one?.path)]), more = files.length - MOST_FILES;
    return more > 0 ? [...files.slice(0, MOST_FILES), ["edited", `And ${more} more files.`]] : files;
  }
  return [["ran", hide(name)]];
}

/** What it says and which kind that is, or nothing if it is no news for Orchard. */
function meaning(item, output, how) {
  const { hide, message } = how;
  switch (item.type) {
    case "message": {
      const text = words(item);
      if (item.role === "assistant") return [["said", hide(text)]];
      return item.is_meta || text === message ? [] : [["said", `Somebody wrote in Omnigent: ${hide(text)}`]];
    }
    case "function_call": return call(item, output, how);
    // The command was told before, while something else went on.
    case "function_call_output": return item.call ? call(item.call, item.output, how) : [];
    case "terminal_command":
      if (isRefused(item)) return [];
      if (isAnswer(item)) return [["problem", UNREFUSED]];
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
  if (all.length > MOST_READ) whole.push("The rest of this is only in Omnigent.");
  return whole.filter((part) => !isBlank(part)).map((part) => ({ kind, text: part, sent: false }));
}

/** The outputs that say that a command failed which this page does not have. */
export function lone(items) {
  const calls = items.filter(({ type }) => type === "function_call").map(({ call_id: id }) => id);
  return items.filter((one) => one.type === "function_call_output" && !calls.includes(one.call_id)
    && FAILED.test(one.output));
}

/** One page of items as lines, and the last item that they tell of. A command waits for its end, unless
 * something follows it. One with `!` waits for its answer in any case, and `asks` names it. */
export function take(items, { room, isMore, isOver, ...how }) {
  const taken = { lines: [], place: null, isAll: false, asks: null, isOpen: false };
  const outputs = new Map(items.filter(({ type }) => type === "function_call_output")
    .map((one) => [one.call_id, one.output]));
  for (const [at, item] of items.entries()) {
    const isLast = at === items.length - 1, isStuck = at === 0 && isMore;
    const waits = item.type === "function_call" && !outputs.has(item.call_id) && isLast && !isStuck;
    if (waits && (isMore || !isOver)) return taken;
    if (isAsked(item) && !isOver && !items.slice(at).some(isAnswer)) return { ...taken, asks: item.id };
    taken.isOpen ||= isAnswer(item) && !isRefused(item);
    const lines = meaning(item, outputs.get(item.call_id), how).flatMap(parts);
    if (taken.lines.length + lines.length > room) return taken;
    taken.lines.push(...lines);
    taken.place = item.id;
  }
  return { ...taken, isAll: !isMore };
}
