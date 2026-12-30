import { useEffect, useRef, useState, type ReactNode } from "react";
import { LONGEST_MESSAGE } from "../api/generated.ts";
import * as paths from "../api/paths.ts";
import type { Agent, BeginWithLead, Begun, LeadMessage, Project, WriteToLead } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { beside, DRAFT_GONE, DraftChip, Composer, giveBack, hasLines, madeFor, type Begins, Field as Words, isWhatWasSent, Known, Note, notesOf, putAway, ROUND, SEND, sentAt, Tool, type HandedOver, type IsAbout, type WithDraft, type Written } from "../talk/Composer.tsx";
import { isWaiting } from "../talk/steps.ts";
import { seenElsewhere, seenWith } from "../talk/Ways.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Field, More, Wait } from "../ui/parts.tsx";
import { ProjectName } from "../ui/project.tsx";
import { href, NEW } from "../ui/route.ts";
import { useNothingShown, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDemo, useDraft, useHandsOver, useHost, useRead, useRenewing, useSending, useSettled } from "../ui/use.ts";
import { tooLong } from "../ui/words.ts";
import { leadPanel } from "./about.ts";
import { NotListed, PaidBy } from "./AgentLine.tsx";
import { askingFirst } from "./AskAgain.tsx";
import { sentAsks } from "./Asks.tsx";
import { accountsChanged, chosenAccount, notReady, pauseFor, terms } from "./facts.ts";
import { aimMeant, guessed, IntentFields, sentAim, wrongAim, type Intent } from "./InitiativeForm.tsx";
import { theLead, toLead } from "./LeadRun.tsx";
import { LeadTool } from "./LeadTalk.tsx";
import { useAccounts } from "./Limit.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { guess, UNNAMED } from "./named.ts";
import { ChooseRepository } from "./NewProject.tsx";

// Where the owner says what they want: one field to the Lead of a project. If the project has no Lead yet, or is not there yet,
// they choose the model right here, and the tap that sends makes what is missing. See docs/decisions/003-dispatch.md.

/** The field. Whoever has just chosen another project goes on there. */
export const WISH = "wish";

/** Where the owner's words go: to a project, or to one that the tap makes. Absent until they say. */
export type Where = { project: Project } | typeof NEW | undefined;

/** What the owner chose beside their words, for as long as these are not sent. */
interface Start {
  agent?: Agent;
  /** What they called the new project. Until then it is called after their words. */
  name?: string;
  /** Where they want it. Until then it stands beside the others. */
  folder?: string;
  aim?: Intent;
  /** They look for a repository that they have. */
  takes?: boolean;
}
/** What is undefined goes back to what Orchard chooses. */
type Changes = { [K in keyof Start]?: Start[K] | undefined };
/**
 * A tap that nobody knows the end of. Only the very same one is safe to repeat, so its ID is kept with it, also over a reload.
 * `newest` is what the Lead's conversation had by then.
 */
interface Tapped { requestId: string; body: Omit<BeginWithLead, "requestId">; newest: number }

const startOf = (key: string) => `${key} start`;
const tappedOf = (key: string) => `${key} begun`;
const sentFrom = (key: string) => `${paths.beginnings} ${key}`;

/** Where such a tap went, if nobody knows its end: a project's ID, or "new". Until then these words go nowhere else. */
export function useBegunIn(key: string): string | undefined {
  const [tapped] = useDraft<Tapped>(tappedOf(key));
  return tapped && (tapped.body.projectId ?? NEW);
}

/** The account that the owner chose for a Lead that is not there yet, and up to where a thread went with it if nobody knows the end of that tap. */
export function useChosenLead(key: string): { accountId: string | undefined; newest: number | undefined } {
  const [start] = useDraft<Start>(startOf(key));
  const [tapped] = useDraft<Tapped>(tappedOf(key));
  return { accountId: tapped?.body.accountId ?? start?.agent?.accountId, newest: tapped?.body.thread?.newest };
}

/** Adds the owner's words for one thing to those for another, with what they chose there. Nothing that stands there is lost. */
export function moveWords(host: ReturnType<typeof useHost>, from: string, to: string): void {
  const words = host.draft<string>(from) ?? "";
  if (words.trim()) seenWith(from, to, !standsAt(host, to).trim());
  addWords(host, to, words);
  const start = host.draft<Start>(startOf(from));
  if (start && !host.keptDraft<Start>(startOf(to))) host.setDraft(startOf(to), start);
  for (const one of [from, startOf(from)]) host.setDraft(one, undefined);
}
export function addWords(host: ReturnType<typeof useHost>, to: string, words: string): void {
  if (!words.trim()) return;
  const there = standsAt(host, to);
  if (there.trim() && there !== host.draft<string>(to)) seenElsewhere(to);
  host.setDraft(to, hasLines(there, words) ? there : beside(there, words));
}
/**
 * What is written there, by another window since this page was loaded or else here. Words that somebody sends right now are
 * not left to send: if they do not arrive, `giveBack` puts them back beside what stands there then.
 */
function standsAt(host: ReturnType<typeof useHost>, key: string): string {
  const go = [host.keptDraft<{ told: { text?: string } }>(`${key} sent`)?.told, host.keptDraft<Tapped>(tappedOf(key))?.body].map((one) => one?.text?.trim());
  return [host.keptDraft<string>(key), host.draft<string>(key)].find((there) => there?.trim() && !go.includes(there.trim())) ?? "";
}

/**
 * Lets go of a tap without knowing its end. The folder of a new project stays the one that was sent: if it was made after all,
 * the next tap is refused, and does not make a second one beside it.
 */
function letGo(host: ReturnType<typeof useHost>, key: string): void {
  const body = host.draft<Tapped>(tappedOf(key))?.body, project = body?.project;
  giveBack(host, key, body);
  if (project) host.setDraft(startOf(key), { ...host.draft<Start>(startOf(key)), name: project.name, folder: project.folder });
  host.setDraft(tappedOf(key), undefined);
}

/** Nothing of a tap that arrived is left to send. */
function gone(host: ReturnType<typeof useHost>, key: string, { body }: Tapped): void {
  putAway(host, key, body.text);
  for (const one of [startOf(key), tappedOf(key)]) host.setDraft(one, undefined);
}

interface Goes {
  where: Where;
  label: string;
  /** Why nothing goes out without words. */
  without: string;
  written: Written;
  /** As long as nobody needs to know more. */
  quiet?: boolean;
  /** Afterwards, if the owner is still here. `made` is the initiative that the tap made. */
  next: (project: string, made?: string) => void;
  /** What stands first in the line below the words. */
  tools?: ReactNode;
  id?: string;
  thread?: HandedOver;
  /** What the words are about. A new project is called after that if they say nothing themselves. */
  about?: string;
  draft?: WithDraft | undefined;
  initiative?: { id: string; name: string; off?: string | undefined } | undefined;
  begins?: Begins | undefined;
  /** What a message was about that did not arrive. */
  back?: (about: IsAbout["of"]) => void;
  /** They chose one that they have, in place of a new one. */
  take?: (project: string) => void;
}

/** One field to the Lead, on a page that is not its conversation. */
export function ToTheLead(goes: Goes) {
  const { where, written, id = WISH } = goes;
  const begun = useBegunIn(written.key);
  const lead = where !== undefined && where !== NEW && begun === undefined ? where.project.lead : undefined;
  return lead ? <HasLead {...goes} project={(where as { project: Project }).project} /> : <Hands to={id}><FirstWords {...goes} /></Hands>;
}

/** Once the Lead is there, its field takes the place of the one in here, and the owner can be writing in that. */
function Hands({ to, children }: { to: string; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  useHandsOver(box, to);
  return <section ref={box} aria-label="Write to the Lead" className="grid w-full grid-cols-[minmax(0,1fr)] gap-4">{children}</section>;
}

/** What else a start gives to the Lead, where one does not see it. */
const Also = ({ project, talk }: { project: Project["id"]; talk: LeadMessage[] }) => talk.some(isWaiting) &&
  <p>The Lead also gets what you wrote to it before and what has no answer yet. It stands in <a className="text-primary" href={href(["projects", project], { panel: leadPanel(project) })}>its thread</a>.</p>;

function HasLead({ project, label, without, written, quiet = false, next, back, tools, id = WISH, thread, draft, initiative, begins }: Goes & { project: Project }) {
  const host = useHost();
  const change = useChange(undefined, true);
  const accounts = useAccounts().value;
  const said = useRead(paths.read.leadTalk(project.id));
  const talk = said.value;
  const nothing = useRef<HTMLButtonElement>(null);
  const lead = project.lead!;
  const field = { id, label, placeholder: label, written };
  // Before what was said is here, nobody knows what the Lead gets with it.
  const account = talk && accounts?.find((one) => one.id === lead.accountId);
  const at = sentAt({ talk: paths.read.leadTalk(project.id) }, written.key, begins);
  const sending = useSending(at);
  // As in `Composer`, which has nothing to stand below here.
  const letsGo = () => {
    host.forget(at);
    giveBack(host, written.key, written.told);
    written.tell(undefined);
    focusOn(id);
    if (written.told?.about) back?.(written.told.about);
  };
  if (!talk && said.refusal) return (
    <Hands to={id}>
      <Words {...field} busy={sending} tap={nothing} tools={tools} undo={letsGo}>{null}</Words>
      <Wait of={said} what="what you and the Lead wrote">{() => null}</Wait>
    </Hands>
  );
  return (
    <>
      {talk && !quiet && <Also project={project.id} talk={talk} />}
      <Composer {...field} to={theLead(project.id, lead)} talk={talk} change={change} without={without} done={() => host.setDraft(startOf(written.key), undefined)} next={(arrived) => next(project.id, madeFor(arrived))} {...(back && { back })} {...(thread && { thread })} draft={draft} initiative={initiative} begins={begins}
        {...toLead(project.paused, lead, account)} tools={<>{tools}<LeadTool project={project} lead={lead} /></>} />
      {account && (notReady(account) !== undefined || account.limit) && written.text && <Stays />}
    </>
  );
}

/** So that nobody fears for their words, or waits for Orchard to send them. */
const Stays = () => <p className="text-sm text-muted-foreground">Your words stay here until you send them. Orchard never sends them by itself.</p>;

/** Whether the tap arrived whose answer was lost. Then its words are in a conversation, and nothing is left to send. */
function useArrival(key: string, next: Goes["next"]): void {
  const host = useHost();
  const [tapped] = useDraft<Tapped>(tappedOf(key));
  const at = sentFrom(key);
  const sending = useSending(at);
  const projects = useRead(tapped && paths.read.projects).value;
  const { projectId, project: fresh } = tapped?.body ?? {};
  const found = projects?.find((one) => one.lead && (fresh ? one.repo === fresh.folder : one.id === projectId));
  const said = useRead(found && paths.read.leadTalk(found.id));
  const arrived = tapped && !sending && found && said.value?.findLast((one) => one.from === "owner" && one.n > tapped.newest && isWhatWasSent(one, tapped.body));
  const to = arrived ? found!.id : undefined;
  const made = arrived ? madeFor(arrived) : undefined;
  useEffect(() => {
    if (to !== undefined) {
      host.forget(at);
      gone(host, key, tapped!);
      next(to, made);
    }
  }, [host, key, at, to]);
}

/**
 * The Lead can be gone since a tap to it whose answer was lost. The Host still knows such a tap by its ID, so the page offers the
 * very same one again. Of one without an ID the conversation says whether it arrived, and if not, the words are the owner's again.
 */
function useLeftOver(project: Project | undefined, { key, told, tell }: Written, begins: Begins | undefined, next: Goes["next"]) {
  const host = useHost();
  const id = project?.id;
  const to = paths.read.leadTalk(id ?? "");
  const at = sentAt({ talk: to }, key, begins);
  const said = useRead(told && project && to).value;
  const change = useChange(undefined, true);
  const busy = useSending(at) || change.busy;
  const known = !useRenewing() && !busy && said !== undefined;
  const done = () => {
    tell(undefined);
    putAway(host, key, told?.text);
    host.setDraft(startOf(key), undefined);
  };
  const free = () => {
    giveBack(host, key, told);
    tell(undefined);
  };
  useEffect(() => {
    if (!told || !known) return;
    const arrived = said.findLast((one) => one.from === "owner" && one.n > told.newest && isWhatWasSent(one, told));
    if (arrived) { done(); next(id!, madeFor(arrived)); }
    else if (told.requestId === undefined) free();
  }, [host, key, told, known, said]);
  if (!told) return undefined;
  const { requestId, ...sent } = told;
  return {
    change: { ...change, busy },
    undo: () => { host.forget(at); free(); },
    again: requestId === undefined ? undefined : () => {
      host.recall(at, sent, requestId);
      void change.send<LeadMessage[], WriteToLead>(to, sent, {
        say: "Your words are with the project", at, again: true, refused: free, done,
        next: (now) => next(id!, madeFor(now.findLast((one) => one.from === "owner" && one.n > sent.newest && one.text === sent.text))),
      });
    },
  };
}

function FirstWords({ where, label, without, written, quiet = false, next, tools, id = WISH, thread, about, draft, initiative, begins, take }: Goes) {
  const { key } = written;
  const at = sentFrom(key);
  const host = useHost();
  const demo = useDemo();
  const accounts = useAccounts().value;
  const [start = {}, keep] = useDraft<Start>(startOf(key));
  const set = (more: Changes) => {
    const now = Object.fromEntries(Object.entries({ ...host.draft<Start>(startOf(key)), ...more }).filter(([, value]) => value !== undefined));
    keep(Object.keys(now).length ? now : undefined);
  };
  const [tapped, tell] = useDraft<Tapped>(tappedOf(key));
  useArrival(key, next);
  const sends = useChange(undefined, true);
  const tap = useRef<HTMLButtonElement>(null);
  const project = where === NEW ? undefined : where?.project;
  const fresh = where === NEW;
  // One that lost its Lead can have a conversation.
  const said = useRead(project && paths.read.leadTalk(project.id)).value;
  const leftOver = useLeftOver(project, written, begins, next);
  // It can also be on its way from before the owner left and came back.
  const sending = useSending(at) || sends.busy;
  const change = leftOver?.change ?? { ...sends, busy: sending };
  const locked = tapped !== undefined || leftOver !== undefined || change.busy;
  const words = (tapped ? tapped.body.text ?? "" : written.text);
  const text = words.trim();
  const idle = !text && !draft;

  const name = tapped?.body.project?.name ?? start.name ?? ([text, draft?.title, about].map((from) => guess(from ?? "", begins !== undefined)).find(Boolean) ?? (idle ? "" : UNNAMED));
  const settled = useSettled(name.trim() || UNNAMED);
  // It goes on being read while a tap is on its way: if something was there by then, a free one stands here right away.
  const own = start.folder !== undefined;
  const asks = fresh && !own ? paths.read.newFolder(settled) : undefined;
  const free = useRead(asks);
  const folder = tapped?.body.project?.folder ?? start.folder?.trim() ?? (settled === (name.trim() || UNNAMED) ? free.value?.path : undefined);

  const agent = tapped ? { accountId: tapped.body.accountId, ...(tapped.body.asks && { asks: tapped.body.asks }) } : start.agent;
  const account = accounts?.find((one) => one.id === agent?.accountId);
  const named = begins || !fresh ? undefined : aimMeant(start.aim);
  const aim = begins?.aim ?? (named && sentAim(named));
  const pause = pauseFor(project);
  const shown = useShown(accounts && {
    accounts: accounts.map(terms), agent, pause: pause && { pause: pause.pause }, where: { project: project?.id, name: fresh ? name.trim() : undefined, folder: fresh ? folder : undefined, own },
    newest: said?.at(-1)?.n ?? 0, thread: thread && { newest: tapped?.body.thread?.newest ?? thread.newest }, initiative: initiative && { id: initiative.id, name: initiative.name }, aim,
  }, {
    accounts: (was, now) => (idle ? undefined : accountsChanged(was, now, agent?.accountId ?? "")),
    // These the owner chooses themselves, right here. A tap here starts only this Lead.
    agent: () => undefined, pause: () => undefined, newest: () => undefined, aim: () => undefined,
    where: (was, now) => (idle || was.project !== now.project || was.name !== now.name || was.own !== now.own || now.own || was.folder === undefined || now.folder === undefined || was.folder === now.folder ? undefined : "the folder of the new project"),
    thread: (was, now) => (idle || was?.newest === now?.newest ? undefined : "the thread, which has a new message"),
    initiative: (was, now) => (idle || was?.id !== now?.id || was?.name === now?.name ? undefined : "the name of the initiative"),
  });
  const off = tooLong("The message", text, LONGEST_MESSAGE) ?? (idle ? without
    : tapped ? undefined
    : leftOver ? (leftOver.again ? undefined : "Off until it is known whether your last tap arrived.")
    : draft?.gone ? DRAFT_GONE
    : where === undefined ? "Choose a project first."
    : start.takes && fresh ? "First choose your repository, or go back to a new folder."
    : !accounts ? "Off until the accounts have loaded."
    : !accounts.length ? "No agent tool was found."
    : !account ? "Choose a model for the Lead first."
    : notReady(account) ?? initiative?.off ?? begins?.off ?? (!fresh ? undefined
    : !name.trim() ? "Give the project a name."
    : free.refusal && folder === undefined ? free.refusal.message
    : folder === undefined ? "Off until a free folder is found."
    : !folder.startsWith("/") ? "Enter the full path of the folder, starting with “/”."
    : named && wrongAim(named)));

  const send = (sent: Tapped) => {
    tell(sent);
    host.recall(at, sent.body, sent.requestId);
    void change.send<Begun, BeginWithLead>(paths.beginnings, sent.body, {
      say: fresh ? "The project is there, and its Lead has started with your words" : begins ? "The initiative is there. The Lead has started with your words" : "The Lead has started and gets your words", at,
      // Whatever became of the page, nothing of this is left to send.
      done: () => gone(host, key, sent),
      refused: () => { giveBack(host, key, sent.body); tell(undefined); },
      again: tapped !== undefined,
      next: ({ projectId, initiativeId }) => next(projectId, initiativeId),
    });
  };
  const begin = (was: NonNullable<typeof shown.facts>) => {
    const by = was.accounts.find((one) => one.id === was.agent?.accountId);
    if (by) send({ requestId: host.newId(), newest: was.newest, body: {
      ...(was.where.project !== undefined ? { projectId: was.where.project } : { project: { name: was.where.name!, folder: was.where.folder! } }),
      ...(text && { text }), ...(thread && was.thread && { thread: { threadId: thread.id, newest: was.thread.newest } }), ...(draft && { draft: draft.number }),
      ...(was.initiative && { initiative: was.initiative.id }), ...(was.aim && { newInitiative: was.aim }),
      ...chosenAccount(by), ...sentAsks(was.agent), ...was.pause,
    } });
  };
  const more = !quiet || !idle;
  const says = !idle && fresh ? "Create and send" : !idle && account?.limit ? "Try anyway" : undefined;
  const nothing = useNothingShown();
  const button = {
    look: "go" as const, change, hush: idle, button: tap, ...(says ? { size: "sm" as const } : { className: ROUND }), ...askingFirst(account),
    about: [notesOf(id, account, project?.paused), thread?.says, draft && `${id}-draft`, fresh && (locked || !start.takes) && "new-project-what"].filter(Boolean).join(" "),
  };
  return (
    <>
      <Words id={id} label={label} placeholder={label} written={{ text: words, set: written.set, told: tapped ?? written.told }} busy={change.busy} tap={tap} draft={draft !== undefined}
        above={draft && <DraftChip id={`${id}-draft`} draft={draft} sent={locked} />} undo={() => { host.forget(at); leftOver?.undo(); letGo(host, key); focusOn(id); }}
        tools={<>{tools}{where !== undefined && accounts && accounts.length > 0 && (
          <Tool account={account}>
            <ModelPicker quiet setting called="Model for the Lead" none="Choose a model for the Lead" accounts={accounts} chosen={agent} onPick={(agent) => set({ agent })} whyNot={notReady} disabled={locked} />
          </Tool>
        )}{project?.paused && <Note of="pause">The project is paused.</Note>}</>}>
        {tapped || leftOver ? <Act key="send" {...button} shown={nothing} off={off} onAct={() => (tapped ? send(tapped) : leftOver?.again?.())}>{says ?? SEND}</Act>
          : <Act key="send" {...button} shown={shown} off={off} onAct={begin}>{says ?? SEND}</Act>}
      </Words>
      {more && project && <p><ProjectName of={project} /> has no Lead yet. A Lead reads the project and proposes tasks. It also sees the questions of workers before you do.</p>}
      {more && accounts?.length === 0 && <p>No agent tool was found. Look at <a className="text-primary" href={href(["accounts"])}>Agents and plans</a>. Your words stay here.</p>}
      {more && account && (
        <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2 text-sm">
          <p className="text-muted-foreground"><PaidBy account={account} /></p>
          <NotListed account={account} asks={agent?.asks} />
          <Known account={account} who="Lead" below />
          {text && (notReady(account) !== undefined || account.limit) && <Stays />}
        </div>
      )}
      {fresh && <NewHere field={id} start={start} set={set} name={name} folder={folder} refusal={start.folder === undefined ? free.refusal?.message : undefined} locked={locked} demo={demo} take={take} beside={begins !== undefined} />}
    </>
  );
}

/** What the tap makes besides, and how to have it otherwise. */
function NewHere({ field, start, set, name, folder, refusal, locked, demo, take, beside }: {
  field: string; start: Start; set: (more: Changes) => void; name: string; folder: string | undefined; refusal: string | undefined; locked: boolean; demo: boolean; take: ((project: string) => void) | undefined; /** The initiative is what the words are for, so it has a name of its own beside this. */ beside: boolean;
}) {
  const named = name.trim() !== "";
  // While the next one is looked for, the last one stays, so that nothing below it jumps.
  const [last, setLast] = useState(folder);
  if (folder !== undefined && folder !== last) setLast(folder);
  if (start.takes && take && !locked) return (
    <section aria-labelledby="new-project" className="grid grid-cols-[minmax(0,1fr)] gap-4 border-t border-border pt-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="new-project" tabIndex={-1} className="text-base font-semibold">Your repository</h2>
        <Button variant="outline" size="sm" className="touch:min-h-touch" onClick={() => { set({ takes: undefined }); focusOn("takes-own"); }}>Back to a new folder</Button>
      </div>
      <ChooseRepository pick={({ id }) => { set({ takes: undefined }); take(id); }} />
    </section>
  );
  return (
    <section aria-label="New project" className="grid grid-cols-[minmax(0,1fr)] gap-4 border-t border-border pt-3">
      <fieldset disabled={locked} className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Field label={beside ? "Name of the project" : "Name"} hint={guessed(start.name === undefined && !locked, name)}>
          {(ids) => <input {...ids} value={name} autoComplete="off" onChange={(event) => set({ name: event.target.value })} onBlur={() => { if (!name.trim()) set({ name: undefined }); }} />}
        </Field>
        {start.folder === undefined ? (
          <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-1">
            <p id="new-project-what" aria-busy={(named && folder === undefined) || undefined}>{refusal !== undefined && folder === undefined ? <Inert text={refusal} />
              : !named ? "Orchard makes a folder for it with an empty git repository, and nothing on GitHub."
              : last === undefined ? "Looking for a free folder…" : <>Orchard makes the folder <code className="wrap-anywhere"><Inert text={last} /></code> with an empty git repository, and nothing on GitHub.</>}</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <button type="button" className="link touch:min-h-touch" onClick={() => { set({ folder: last ?? "" }); focusOn("new-folder"); }}>Change the folder</button>
              {!demo && take && <button id="takes-own" type="button" className="link touch:min-h-touch" onClick={() => { set({ takes: true }); focusOn("new-project"); }}>Use a repository that I have</button>}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-1">
            <div className="field">
              <label htmlFor="new-folder">New folder</label>
              <p className="quiet" id="new-project-what">Orchard makes it with an empty git repository, and nothing on GitHub. Choose a folder that does not exist yet.</p>
              <input id="new-folder" aria-describedby="new-project-what" value={start.folder} spellCheck={false} autoComplete="off" autoCapitalize="off" onChange={(event) => set({ folder: event.target.value })} />
            </div>
            <button type="button" className="link touch:min-h-touch" onClick={() => { set({ folder: undefined }); focusOn(field); }}>Let Orchard choose the folder</button>
          </div>
        )}
        {!beside && <More title="Name an initiative, if you like" open={start.aim !== undefined}>{() => (
          <div role="group" aria-label="Initiative" className="grid w-full grid-cols-[minmax(0,1fr)] gap-4">
            <p className="text-muted-foreground">An initiative joins several tasks to one goal. Without one the Lead may suggest it.</p>
            <IntentFields intent={start.aim} set={(aim) => set({ aim })} />
          </div>
        )}</More>}
      </fieldset>
    </section>
  );
}
