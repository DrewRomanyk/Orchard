// Finds one thread and reads it, with everything that is so now.
import { createHash } from "node:crypto";
import { accountFor, isOwn, ODD, Refused } from "./slack.mjs";
import { mentioned, plain, short, withSigns } from "./words.mjs";

/** Stands beside an answer in Slack, where other apps can read it. It proves later which operation wrote the answer. */
export const MARK = "orchard_operation";
/** Orchard takes no more entries. */
const MOST = 200;
const MOST_PAGES = 20;
/** Each is a question to Slack at every look, and it takes about 100 in a minute. */
const MOST_PEOPLE = 60;
/** Slack gives apps that were made for others no more messages at once, and one page in a minute. */
const FEW = 15;

const DIRECT = "This is a direct message. This kind only reads threads in channels.";
const none = (hosts) => (hosts ? `There is no token for this workspace, only for: ${hosts}. Slack gives one for each.` : "There is no token for this workspace.");

export const accountOf = (team) => accountFor((one) => one.team === team, none);
export const linkTo = ({ host }, channel, root, ts = root) => `https://${host}/archives/${channel}/p${ts.replace(".", "")}${ts === root ? "" : `?thread_ts=${root}&cid=${channel}`}`;
export const isDeleted = (messages, root) => !messages.some(({ ts, subtype }) => ts === root && subtype !== "tombstone");

export async function find(text) {
  const { host = "", pathname = "", searchParams } = URL.canParse(text) ? new URL(text) : {};
  if (!host.endsWith(".slack.com")) return { not_mine: "This is no link to a message in Slack." };
  const [, channel, seconds, rest] = pathname.match(/^\/archives\/([A-Z][A-Z0-9]+)\/p(\d+)(\d{6})\/?$/) ?? [];
  if (!channel) return { not_mine: "This link to Slack names no message. In the menu of the message, choose “Copy link”." };
  const ts = `${seconds}.${rest}`;
  try {
    if (channel[0] === "D") throw new Refused(DIRECT);
    // In a large organization a workspace can have links with another address than the one that its token names.
    const at = await accountFor(async (one) => one.host === host || (one.org && await linkFrom(one, channel, ts) === host), none);
    const info = await channelOf(at, channel);
    const firstOf = async (thread) => {
      const { messages: [first] = [] } = await at.get("conversations.replies", { channel, ts: thread, limit: "1" });
      return first?.ts ? first : Promise.reject(new Error(ODD));
    };
    const inThread = searchParams.get("thread_ts");
    let first = await firstOf(/^\d+\.\d{6}$/.test(inThread) ? inThread : ts);
    const root = first.thread_ts ?? first.ts;
    // The documentation does not say whether the time of an answer gives the thread from its start.
    if (first.ts !== root) first = await firstOf(root);
    const { title } = await about(at, info, [first], root);
    return { found: { id: `${at.team}/${channel}/${root}`, title, link: linkTo(at, channel, root), place: `${at.host}/${info.name}` } };
  } catch (error) {
    return { failed: error.message };
  }
}

async function linkFrom(at, channel, ts) {
  const { permalink } = await at.get("chat.getPermalink", { channel, message_ts: ts }).catch(() => ({}));
  return URL.canParse(permalink) && new URL(permalink).host;
}

async function channelOf(at, id) {
  const { channel } = await at.get("conversations.info", { channel: id });
  if (!channel) throw new Error(ODD);
  if (channel.is_im || channel.is_mpim) throw new Refused(DIRECT);
  return { ...channel, name: short(channel.name ?? id) };
}

/** All messages of the thread as Slack has them, the oldest first. */
export async function read(at, channel, root) {
  const all = new Map();
  let cursor = "";
  for (let page = 0; page < MOST_PAGES; page++) {
    const said = await at.get("conversations.replies", { channel, ts: root, limit: "200", include_all_metadata: "true", ...(cursor && { cursor }) }).catch((error) => {
      if (page === 1 && error.notBefore && all.size <= FEW) error.message += " It gives this app only a few messages at once, as it does with apps that were made for others. README.md of this kind says how to make your own.";
      throw error;
    });
    if (!Array.isArray(said.messages)) throw new Error(ODD);
    for (const message of said.messages) if (message.ts) all.set(message.ts, message);
    cursor = said.response_metadata?.next_cursor;
    if (!said.has_more) return [...all.values()].sort((one, other) => one.ts - other.ts);
    if (!cursor) throw new Error(ODD);
  }
  throw new Error(`The thread has more than ${all.size} messages, and this program reads no longer ones.`);
}

/** The order of keys means nothing in JSON, and Slack does not promise one. */
const sorted = (_, value) => (value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([one], [other]) => (one < other ? -1 : 1))) : value);

/** What a yes is about: every message as Slack keeps it, and not the names or reactions. Slack has no such number. */
export function versionOf(messages) {
  const all = messages.map(({ ts, user, bot_id, subtype, text, edited, attachments, blocks, files }) => (
    // A preview of a link comes later than its message and changes no word. So beside a text the rest counts only by the time of an edit.
    [ts, user ?? bot_id ?? null, subtype === "tombstone", text ?? "", edited?.ts ?? null, text ? null : [attachments ?? null, blocks ?? null], (files ?? []).map(({ id }) => id)]));
  return createHash("sha256").update(JSON.stringify(all.sort(([one], [other]) => one - other), sorted)).digest("hex").slice(0, 40);
}

/** Who has which name. Slack's messages only have numbers. */
async function peopleOf(at, messages) {
  const wanted = messages.flatMap(({ user, bot_id, edited, text }) => [user ?? bot_id, edited?.user, ...mentioned(text ?? "")]).filter(Boolean);
  const names = new Map();
  for (const id of new Set(wanted)) {
    if (names.size === MOST_PEOPLE) break;
    names.set(id, id[0] === "B" ? await appCalled(at, id) : await personCalled(at, id));
  }
  return (id) => names.get(id) ?? id;
}

const missing = (code, says) => (error) => {
  if (error.code === code || error.code === "user_not_visible") return says;
  // Any other trouble with one name would look as if somebody had edited their words.
  throw error;
};

async function personCalled(at, id) {
  const said = await at.get("users.info", { user: id }).catch(missing("user_not_found", `somebody who is gone (${id})`));
  if (typeof said === "string") return said;
  const { name, real_name, deleted, is_bot, team_id, profile = {} } = said.user ?? {};
  const called = short(profile.display_name || real_name || name || id);
  if (is_bot) return `${called} (app)`;
  // Anybody can take the name of a colleague in a workspace of their own.
  return `${called}${team_id && team_id !== at.team ? " (of another workspace)" : ""}${deleted ? ", who is gone" : ""}`;
}

async function appCalled(at, id) {
  const said = await at.get("bots.info", { bot: id }).catch(missing("bot_not_found", `an app that is gone (${id})`));
  return typeof said === "string" ? said : `${short(said.bot?.name || id)} (app)`;
}

const cut = (text) => (text.length > 16_000 ? `${text.slice(0, 15_999)}…` : text);
const iso = (ts) => new Date(ts * 1000).toISOString();
const size = (value) => Buffer.byteLength(JSON.stringify(value));

function wordsOf(at, message, nameOf) {
  const { text, attachments = [], files = [], metadata, edited } = message;
  const words = plain(text || attachments.map((one) => one.fallback || one.text || one.title || "").filter(Boolean).join("\n"), nameOf);
  const { operation, signs } = (metadata?.event_type === MARK && metadata.event_payload) || {};
  const own = operation && !edited && typeof signs === "string" && isOwn(at, message) ? withSigns(words, signs) : words;
  const all = [own, ...files.map(({ name, title }) => `(the file ${short(name || title || "without a name")})`)].filter(Boolean);
  return cut(all.join("\n")) || "(something that only Slack can show)";
}

/** Who began it, and the title that follows from it. */
async function about(at, info, messages, root) {
  const nameOf = await peopleOf(at, messages);
  if (isDeleted(messages, root)) return { nameOf, title: `A thread in #${info.name} whose first message was deleted` };
  const first = messages.find(({ ts }) => ts === root);
  return { nameOf, first, title: `${authorOf(first, nameOf)} in #${info.name}: ${short(wordsOf(at, first, nameOf), 80)}` };
}

/** Slack lets an app write under any name, and its messages say it in `username`. So that is never shown. */
function authorOf({ user, bot_id }, nameOf) {
  if (!user) return bot_id ? nameOf(bot_id) : "somebody who is not shown";
  const name = nameOf(user);
  return bot_id && !name.endsWith("(app)") ? `${name}, through an app` : name;
}

/** `room` is how many bytes Orchard takes for this one. */
export async function look(team, channel, root, room) {
  const at = await accountOf(team);
  const info = await channelOf(at, channel);
  const all = await read(at, channel, root);
  const { nameOf, first, title } = await about(at, info, all, root);
  const messages = all.filter(({ subtype }) => subtype !== "tombstone");

  const entryOf = (message) => {
    const { ts, user, bot_id, edited } = message;
    const other = edited?.user && user && edited.user !== user;
    const id = other ? edited.user : user ?? bot_id;
    const name = authorOf(message, nameOf);
    return {
      id: `message-${ts}`, type: ts === root ? "start" : "answer",
      // Whoever edited it wrote these words.
      by: { name: other ? `${nameOf(edited.user)}, who edited a message of ${name}` : name, ...(id && { id: `${team}/${id}` }) },
      text: wordsOf(at, message, nameOf), at: iso(ts), link: linkTo(at, channel, root, ts),
    };
  };
  const answers = messages.filter(({ ts }) => ts !== root);
  const wrote = new Map();
  for (const message of answers) wrote.set(authorOf(message, nameOf), (wrote.get(authorOf(message, nameOf)) ?? 0) + 1);
  const last = messages.at(-1);

  const data = {
    // In a long thread it is older than the oldest entry that is still here.
    start: first ? entryOf(first) : null,
    reactions: messages.slice(-MOST).flatMap(({ ts, reactions = [] }) => reactions.map(({ name, count }) => ({ message: `message-${ts}`, name, count }))).slice(0, 500),
  };
  room -= size(data) + 20_000;
  const newest = messages.slice(-MOST).reverse().map(entryOf);
  const end = newest.findIndex((entry) => (room -= size(entry)) < 0);
  const entries = newest.slice(0, end < 0 ? undefined : end).reverse();
  return {
    title,
    link: linkTo(at, channel, root),
    place: `${at.host}/${info.name}`,
    version: versionOf(all),
    actsAs: at.bot ? `the app ${short(at.name)}` : `${short(at.name)} (a person, not an app)`,
    fields: {
      began_by: first ? authorOf(first, nameOf) : null,
      channel: `#${info.name}`,
      start: first ? "there" : "deleted",
      answers: answers.length,
      answered_by: short([...wrote].map(([name, times]) => (times > 1 ? `${name} (${times})` : name)).join(", ") || "nobody", 2000),
      last_by: last ? authorOf(last, nameOf) : null,
      last_at: last ? iso(last.ts) : null,
      private: info.is_private ?? null,
      // Unknown is no `false` here, because a rule may answer where nobody else reads.
      shared: typeof info.is_ext_shared === "boolean" ? info.is_ext_shared || Boolean(info.is_pending_ext_shared) : null,
      closed: Boolean(info.is_archived || info.is_frozen),
      as_app: Boolean(at.bot),
      // Never true. The action that calls everybody wants it, so that no rule can ever allow that.
      calls_without_you: false,
    },
    entries,
    ...(entries.length < messages.length && { more: true }),
    data,
  };
}
