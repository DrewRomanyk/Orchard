// Changes one ticket. Jira compares no version, so each action reads the ticket right before.
import { isCloud, me, personOf, Refused, send } from "./jira.mjs";
import { commentsOf, historyOf, linkTo, movesOf, read, versionOf } from "./look.mjs";
import { same, short, written } from "./words.mjs";

/** Jira keeps this beside a comment and shows it to nobody. It proves later which operation wrote the comment. */
const MARK = "orchard.operation";
/** The same for a step, in the history of the ticket. */
const markOf = (operation) => ({ type: MARK, extraData: { operation } });

let sent = false;
function write(...request) {
  sent = true;
  return send(...request);
}

function no(why) {
  throw new Refused(why);
}

/** Names the version only if nothing else is another one, because then it could be somebody else's work. */
async function after(base, id, settings, expected) {
  try {
    const now = await read(base, id, settings);
    return { now, ...(versionOf(now) === versionOf(expected) && { version: versionOf(now) }) };
  } catch {
    // It happened all the same.
    return {};
  }
}

const named = (version) => version && { version };

const actions = {
  async comment({ base, id, text, operation }) {
    if (!text.trim()) no("The comment has no words.");
    const { id: number } = await write(base, "POST", `/issue/${id}/comment`, {
      body: isCloud(base) ? written(text) : text,
      properties: [{ key: MARK, value: { operation } }],
    });
    if (!number) throw new Error("Jira took the comment, but does not say which one it is.");
    return { says: "The comment is there.", entry: `comment-${number}` };
  },

  async move({ base, id, settings, ticket, to, operation }) {
    if (same(ticket.status.name, to)) return { says: `It is in “${ticket.status.name}” already.`, version: versionOf(ticket) };
    const moves = await movesOf(base, id, ticket);
    const fits = (test) => moves.filter(test);
    const [exact, other] = [fits(({ name }) => same(name, to)), fits(({ step, to: state }) => same(step, to) || same(state.name, to))];
    const [move, ...more] = exact.length ? exact : other;
    const names = (all) => all.map(({ name }) => `“${name}”`).join(", ");
    if (!move) no(`From “${ticket.status.name}” Jira offers no way to “${short(to)}” now${moves.length ? `, only to: ${names(moves)}` : ", and none to anywhere else for this account"}.`);
    if (more.length) no(`More than one step fits “${short(to)}”. ${exact.length ? "Only Jira itself can tell them apart." : `Name one of: ${names([move, ...more])}.`}`);
    if (move.needs.length) no(`Jira wants something more for this step: ${move.needs.join(", ")}. This kind cannot fill that in, so do the step in Jira: ${linkTo(base, ticket.key)}`);
    await write(base, "POST", `/issue/${id}/transitions`, { transition: { id: move.id }, historyMetadata: markOf(operation) });
    const { now, version } = await after(base, id, settings, { ...ticket, status: move.to });
    // A workflow can go on by itself.
    return { says: now && now.status.id !== move.to.id ? `Jira took the step, and it is in “${now.status.name}” now.` : `It is in “${move.to.name}” now.`, ...named(version) };
  },

  async assign({ base, id, settings, ticket, who }) {
    const nobody = same(who, "nobody");
    const person = nobody ? null : same(who, "me") ? await me(base) : await personCalled(base, ticket.key, who);
    if (ticket.assignee?.id === person?.id) return { says: nobody ? "Nobody has it already." : `${person.name} has it already.`, version: versionOf(ticket) };
    await write(base, "PUT", `/issue/${id}/assignee`, person ? person.own : isCloud(base) ? { accountId: null } : { name: null });
    const { version } = await after(base, id, settings, { ...ticket, assignee: person });
    return { says: nobody ? "Nobody has it now." : `${person.name} has it now.`, ...named(version) };
  },
};

/** Exactly one person who may have this ticket. Jira's search also finds those whose name only begins like that. */
async function personCalled(base, key, who) {
  const search = new URLSearchParams({ [isCloud(base) ? "query" : "username"]: who.trim(), issueKey: key, maxResults: "50" });
  const found = await send(base, "GET", `/user/assignable/search?${search}`);
  if (!Array.isArray(found)) throw new Error("Jira gave no list of people.");
  const fits = found.filter(({ displayName, emailAddress, name }) => [displayName, emailAddress, name].some((one) => one && same(one, who)));
  if (fits.length > 1) no(`${fits.length} people are called “${short(who)}”. Name the e-mail address of the right one.`);
  const person = personOf(base, fits[0]);
  if (person?.id) return person;
  const others = found.slice(0, 5).map(({ displayName }) => displayName).filter(Boolean).join(", ");
  return no(`Jira knows nobody who is called exactly “${short(who)}” and may have this ticket.${others ? ` Similar: ${others}.` : ""}`);
}

export async function act(base, id, { artifact: { version }, action, input, operation, settings }) {
  try {
    // Without it, somebody whose sign-in ended would hear that the ticket is gone.
    await me(base);
    const ticket = await read(base, id, settings);
    if (versionOf(ticket) !== version) no(`Somebody changed it since you looked. It is in “${ticket.status.name}” now.`);
    return { did: await actions[action]({ ...input, base, id, settings, ticket, operation }) };
  } catch (error) {
    return sent && !(error instanceof Refused) ? { unsure: error.message } : { refused: error.message };
  }
}

/** Each comment of this account has to be asked for its mark alone. */
const MOST_ASKED = 20;

const traces = {
  async comment(base, id, operation, mine) {
    const { comments } = await commentsOf(base, id, 100);
    for (const comment of comments.filter(({ author }) => personOf(base, author)?.id === mine.id).slice(0, MOST_ASKED)) {
      const mark = await send(base, "GET", `/comment/${comment.id}/properties/${MARK}`).catch((error) => {
        if (error instanceof Refused && !error.notBefore) return null;
        throw error;
      });
      if (mark?.value?.operation === operation) return { says: "The comment is there.", entry: `comment-${comment.id}` };
    }
  },

  async move(base, id, operation, mine, settings) {
    const { issue } = await read(base, id, settings, { history: true });
    const { changes } = await historyOf(base, id, issue);
    const step = changes.find(({ historyMetadata }) => historyMetadata?.type === MARK && historyMetadata.extraData?.operation === operation);
    const moved = step?.items?.find(({ field, fieldId }) => (fieldId ?? field) === "status");
    return step && { says: moved ? `It went to “${moved.toString}”.` : "It took the step." };
  },
};

export async function didIt(base, id, { action, operation, settings }) {
  try {
    const trace = await traces[action](base, id, operation, await me(base), settings);
    if (trace) return { did: trace };
    return { unsure: "Jira shows no sign of it. It can still have happened, so look there before you try again." };
  } catch (error) {
    return { unsure: error.message };
  }
}
