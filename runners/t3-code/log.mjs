// Turns what T3 Code shows of a thread into lines, wishes and ends of the contract.
import { cut, isBlank, letters, LONGEST, OPEN } from "./clean.mjs";
import { hash } from "./notes.mjs";

export const MOST_READ = 20000;
const MOST_LINES = 200, MOST_PARTS = MOST_READ / LONGEST + 1;
// All that a run asks has to stay readable, and one answer has to fit into one line.
const MOST_ASKED = 20000;

const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export const isOpen = (run) => OPEN.includes(run.status);

/** A call of a tool in one line. What went in and what came back would bury the rest of the log, and
 * the answers of Orchard's own tools hold the whole design. Only why a call failed is told. */
function call(item, text) {
  // T3 Code cuts long texts off, so this is no whole JSON then.
  const [, name] = /^\{"toolName":"([^"\\]+)"/.exec(item.text ?? "") ?? [];
  const isOwn = name?.startsWith("orchard."), shown = name?.replace(".", " ") ?? text;
  if (item.status !== "failed") return [isOwn ? "orchard" : "ran", shown];
  const { output, error } = json(item.text) ?? {}, said = [output].flat().map((part) => part?.text);
  const why = cut([error, output, ...said].find((one) => cut(one)), 1000);
  return ["problem", why ? `${shown}: ${why}` : `${shown} failed.`];
}

/** Orchard writes over the tools of T3 Code, and so can others. Only what somebody wrote in the app
 * says that a person did. */
export const isFromSomebody = ({ type, createdBy, creationSource: source }) =>
  type === "user_message" && createdBy === "user" && ["web", "mobile"].includes(source);

/** What T3 Code 0.1.17 only writes for the agent or about it. Any other kind can hide words of
 * somebody: another message, an answer, a helper with a thread of its own, or one that is new. */
const FROM_NOBODY = [
  "assistant_message", "reasoning", "proposed_plan", "todo_list", "file_change",
  "command_execution", "file_search", "web_search", "dynamic_tool", "checkpoint", "compaction",
  "system_notice", "error", "run_interrupt_request", "run_interrupt_result",
];

/** Whether it is certain that nobody but Orchard wrote this. Its own message is always the first. */
export const isFromNobody = ({ position, type, createdBy, creationSource: source }) =>
  position === 0 ? type === "user_message" && createdBy === "agent" && source === "mcp"
    : FROM_NOBODY.includes(type) && createdBy !== "user";

/** What it says and which kind that is, or nothing if it is no news for Orchard. */
function meaning(item, first) {
  const text = [item.title, item.text].find((one) => cut(one)) ?? "";
  switch (item.type) {
    case "assistant_message": return ["said", item.text];
    case "command_execution": return ["ran", item.commandInput || text];
    case "file_change": return ["edited", text];
    case "error": case "system_notice": return ["problem", item.text || text];
    case "run_interrupt_request": return ["problem", item.text || text];
    // With a second run, T3 Code went on by itself. This is where it says so.
    case "notification": return [item.runId === first ? "said" : "problem", item.text || text];
    case "user_message":
      if (item.position === 0 && !isFromSomebody(item)) return [];
      // An answer that Orchard passed on also looks like one that was not written in the app.
      return ["said", `${isFromSomebody(item) ? "Somebody wrote in T3 Code" : "Written to the agent"}: `
        + (cut(item.text) ? item.text : "a message without text")];
    case "dynamic_tool": return call(item, text);
    // T3 Code wakes the agent when this one is done, so the log names what it waits for.
    case "subagent": return ["ran", `Started a helper: ${text}`];
    // They are shown as a state, or say nothing about the work.
    case "approval_request": case "user_input_request": case "checkpoint": case "reasoning":
      return [];
    default: return ["ran", text];
  }
}

function lines(item, first) {
  const [kind, text] = meaning(item, first);
  if (!kind) return [];
  const all = letters(text), whole = all.slice(0, MOST_READ), parts = [];
  for (let at = 0; at < whole.length; at += LONGEST) {
    parts.push(whole.slice(at, at + LONGEST).join(""));
  }
  if (item.textTruncated || all.length > MOST_READ) {
    parts.push("The rest of this is only in T3 Code.");
  }
  return parts.filter((part) => !isBlank(part))
    .map((part) => ({ kind, text: part, sent: false }));
}

/** The items in order, up to the first that can still change. A message grows until it is done.
 * Anything else is told once something follows it, so a long command holds up nothing. */
export function take(items, first, ended) {
  const taken = { lines: [], place: null };
  for (const [number, item] of items.entries()) {
    const grows = ["idle", "pending", "running", "waiting"].includes(item.status);
    const last = number === items.length - 1;
    if (!ended && grows && (last || item.type === "assistant_message")) break;
    if (taken.lines.length + MOST_PARTS > MOST_LINES) break;
    taken.lines.push(...lines(item, first));
    taken.place = item.position;
  }
  return taken;
}

export function permission(item) {
  const what = [item.commandInput, item.text, item.title].map((one) => cut(one)).find(Boolean);
  return {
    id: hash(item.itemId), for: "permission",
    text: what ?? "T3 Code asks for a permission and does not say for what.",
  };
}

/** A question as Orchard shows it, with what T3 Code wants to hear for each answer. */
export function question({ requestId, questions: told }) {
  const questions = told ?? [], [one] = questions, id = hash(requestId);
  const text = cut(questions.map((each) => each.question).join("\n"));
  const options = (one?.options ?? []).map(({ label, description, value }) => ({
    value: value ?? label,
    shown: cut(description && description !== label ? `${label}: ${description}` : label),
  }));
  const shown = options.map((option) => option.shown);
  const free = one?.allowCustomAnswer === true || !options.length;
  const fits = questions.length === 1 && !one.multiSelect && text && shown.every(Boolean)
    && shown.length <= 20 && new Set(shown).size === shown.length
    && [text, ...shown].join("").length <= MOST_ASKED;
  if (!fits) {
    // The contract answers one question with one text. Only the app can answer these.
    const only = cut(`Answer this in T3 Code: ${text ?? ""}`);
    return { wish: { id, for: "permission", text: only } };
  }
  return {
    wish: { id, for: "question", text, options: shown, free },
    answers: (said) => {
      const value = options.find((option) => option.shown === said)?.value ?? (free ? said : null);
      return value === null ? null : { [one.id]: value };
    },
  };
}

/** T3 Code only has words for why a run failed, so the reason is read from them. */
const REASONS = [
  ["usage_limit", /usage.?limit|rate.?limit|quota|limit (was )?reached/i],
  ["signed_out", /not (signed|logged) in|sign in|log ?in|unauthori[sz]ed|not authenticated/i],
  ["permission_denied", /permission denied|not permitted|not allowed/i],
  ["refusal", /\brefus(ed|al)/i],
  ["connection", /network|connection|timed? ?out|ECONN|ENOTFOUND|unreachable/i],
];

export function endOf(run, items) {
  if (run.status === "completed") return { is: "completed" };
  if (run.status !== "failed") return { is: "interrupted" };
  const error = items.findLast((item) => item.type === "error" && item.runId === run.runId);
  const detail = cut(error?.text, 1000) ?? "T3 Code does not say why.";
  const [because] = REASONS.find(([, words]) => words.test(detail)) ?? ["unknown"];
  const resets = because === "usage_limit" ? { resets: null } : {};
  return { is: "failed", because, detail, ...resets };
}
