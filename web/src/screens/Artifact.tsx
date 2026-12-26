import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { ActsThen as WillAct, Artifact, ArtifactAction, ArtifactEntry, ArtifactField, ArtifactLink, ArtifactNews, ArtifactSummary, ChangeLink, ChoosePerson, ConfirmPlace, HandleNews, How, Kind, Kinds, KindAction, LookAgain, Phase, SeeNews, Task, TaskArtifact, Tone, Unlink } from "../api/types.ts";
import { Button, buttonVariants } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../components/dialog.tsx";
import { Again, Build, Chart, Outside, Page, PullRequest, Switch, Thing, Ticket } from "../components/icons.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { outcomeSaid, requestSaid } from "../ui/asked.ts";
import { allowedBy, differs, howWord, impossible, possible, starts, valueSaid, versionSaid } from "../ui/kinds.ts";
import { Act, More, Place, Quote, Title, Wait, WaitPage, When } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { same, useShown } from "../ui/shown.ts";
import { useChange, useDraft, useHost, useKeepPlace, useRead, useStatus } from "../ui/use.ts";
import { actsMore, actsThen, isFinished, list } from "../ui/words.ts";
import { AskToAct, Draft, inputSaid, isOpen, keyOf, Unsure, type Question } from "./ActOn.tsx";
import { CameOf } from "./CameOf.tsx";
import { Note, takesNotes } from "./Note.tsx";
import { Panel, type Asks } from "./Panel.tsx";
import { ChooseWhoMay, WhoMayLine } from "./WhoMay.tsx";

const ICONS: Record<string, typeof Thing> = { "pull-request": PullRequest, pull_request: PullRequest, switch: Switch, flag: Switch, ticket: Ticket, issue: Ticket, page: Page, document: Page, build: Build, check: Build, chart: Chart, metric: Chart };

export function KindIcon({ icon, large = false }: { icon: string | undefined; large?: boolean }) {
  const One = (icon !== undefined && Object.hasOwn(ICONS, icon) ? ICONS[icon] : undefined) ?? Thing;
  return <span className={cn("grid shrink-0 place-content-center rounded-md bg-muted text-muted-foreground", large ? "size-10 [&_svg]:size-5" : "size-7 [&_svg]:size-4")}><One /></span>;
}

const TONES: Record<Tone, string> = { good: "bg-done", warn: "bg-foreground", bad: "bg-destructive" };

/** A field in a few words. The dot repeats what the kind thinks of it, and the word says it. */
export function FieldValue({ field }: { field: ArtifactField }) {
  const { tone, value, valueTitle, type } = field;
  return (
    <span className="inline-flex min-w-0 items-start gap-1.5">
      {tone && <span aria-hidden="true" className={cn("mt-1.5 size-2 shrink-0 rounded-full", TONES[tone])} />}
      <span className={cn("min-w-0 truncate", tone === "bad" && "text-destructive", value === undefined && "text-muted-foreground")}><Inert text={valueSaid({ type, ...(valueTitle !== undefined && { valueTitles: { [String(value)]: valueTitle } }) }, value)} /></span>
    </span>
  );
}

/** Why what stands here can be old. */
export function Trouble({ of: { state, why, whySince, readAt } }: { of: ArtifactSummary }) {
  if (state === "known") return null;
  return (
    <p className="note" role="status">
      {state === "gone" ? <b>It is gone. </b> : state === "new" ? <b>Orchard has not read it yet. </b> : <><b>Orchard cannot read it{whySince && <> since <When at={whySince} /></>}. </b></>}
      {why && <Inert text={why} />}{state === "unknown" && readAt && <> What stands here is from <When at={readAt} />.</>}
    </p>
  );
}

/** One thing outside, on a page of its own. On a wide screen the same stands beside its task. */
export function ArtifactPage({ taskId, id }: { taskId: string; id: string }) {
  const task = useRead(paths.read.task(taskId));
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-4 px-4 pt-3 pb-16 font-sans text-base sm:px-6">
      <p><a href={href(["tasks", taskId])} className="inline-flex min-h-8 items-center font-semibold text-primary touch:min-h-touch"><span className="whitespace-pre">← </span>{task.value ? <Inert text={task.value.title} /> : "Back to the task"}</a></p>
      <WaitPage of={task} name="task">{(now) => <ArtifactView id={id} task={now} page />}</WaitPage>
    </div>
  );
}

export function ArtifactView({ id, task, page = false }: { id: string; task: Task; page?: boolean }) {
  const all = together({ artifact: useRead(paths.read.artifact(id)), kinds: useRead(paths.read.kinds) });
  const shown = ({ artifact, kinds }: { artifact: Artifact; kinds: Kinds }) => <Shown key={artifact.id} artifact={artifact} kind={kinds.attached.find((one) => one.id === artifact.kindId)} task={task} page={page} />;
  return page ? <WaitPage of={all} name="artifact">{shown}</WaitPage> : <Wait of={all} what="the artifact">{shown}</Wait>;
}

function Shown({ artifact, kind, task, page }: { artifact: Artifact; kind: Kind | undefined; task: Task; page: boolean }) {
  const host = useHost();
  const [question, ask] = useState<Question>();
  const [link, open] = useState<string>();
  const [choosing, choose] = useState<KindAction>();
  const [came, setCame] = useState<Came>();
  const box = useRef<HTMLDivElement>(null);
  useKeepPlace(box, () => true, () => box.current, [paths.read.artifact(artifact.id)]);
  const look = useChange("artifact");
  const { title, fields, actions } = artifact;
  const can = artifact.can.map((one) => possible(one, fields));
  const here = artifact.links.find(({ taskId }) => taskId === task.id);
  const mine = task.artifacts.find((one) => one.artifact.id === artifact.id);
  const newest = useSeen(artifact);
  const lookAgain = () => void look.send<Artifact, LookAgain>(`${paths.artifact(artifact.id)}/look`, {}, { say: "Orchard looked again", shows: paths.read.artifact(artifact.id) });
  const busy = question !== undefined || link !== undefined || choosing !== undefined;
  const of = (name: string) => can.find((one) => one.name === name);
  const asks: Asks = {
    look: lookAgain,
    open: (url) => { if (busy) return false; open(url); return true; },
    named: (name) => of(name)?.title,
    suggest: (name, input, proposal, answered) => {
      const action = of(name);
      if (!action) return "This kind has no such action.";
      const no = impossible(action, artifact);
      if (no !== undefined) return `This cannot work: ${no}`;
      if (busy) return "Orchard is asking something already.";
      const draft = proposal === undefined ? undefined : actions.find((one) => one.id === proposal && one.state === "asks" && one.action === name);
      if (proposal !== undefined && !draft) return "This draft was answered already.";
      const next: Question = { action, input: starts(action, artifact.fields, draft ? draft.input : input), from: draft ?? "panel", answered };
      if (!draft) host.setDraft(keyOf(artifact, next), undefined);
      ask(next);
      return undefined;
    },
  };
  const drafts = actions.filter(({ state }) => state === "asks");
  const unsure = actions.filter(isOpen);
  const notes = task.phaseDetails.find((phase) => takesNotes(phase, task) && !isFinished(phase));
  const beginTask = () => {
    const key = `new-task ${task.projectId}`;
    // What the owner began to write there stays.
    if (host.draft(key) === undefined) host.setDraft(key, { title: "", outcome: `About ${[`“${title}”`, artifact.link].filter((one) => one !== undefined).map((one) => plain(one.replace(/\s+/g, " ").trim()).slice(0, 300)).join(", ")}:\n` });
    go(href(["projects", task.projectId, "new"]));
  };
  const ruled = (action: KindAction) => artifact.rules.find((one) => one.action === action.name && one.projectId === task.projectId);
  // What a rule still waits for stays in sight, also while it cannot work.
  const listed = can.filter((one) => impossible(one, artifact) === undefined || (ruled(one)?.who ?? "owner") !== "owner");
  const doing = (some: KindAction[]) => kind && (
    <ul className="grid w-full list-none divide-y divide-border border-y border-border">
      {some.map((action) => {
        const no = impossible(action, artifact);
        return (
          <li key={action.name} className="grid gap-1.5 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h4 className="font-semibold"><Inert text={action.title} /></h4>
                {action.says !== action.title && <p className="text-sm text-muted-foreground"><Inert text={action.says} /></p>}
                {differs(action, artifact.place).map((one) => <p key={one} className="text-sm text-muted-foreground"><Inert text={one} /></p>)}
                {no !== undefined && <p className="text-sm">Not possible: <Inert text={no} /></p>}
              </div>
              {no === undefined && <Button variant="outline" className="shrink-0" aria-label={`${action.title}…`} disabled={kind.agreedAt === undefined || artifact.state === "gone"} focusableWhenDisabled onClick={() => ask({ action, input: starts(action, artifact.fields), from: "you" })}>Do it…</Button>}
            </div>
            <WhoMayLine artifact={artifact} kind={kind} action={action} projectId={task.projectId} taskId={task.id} here={ruled(action)} choose={() => choose(action)} />
          </li>
        );
      })}
    </ul>
  );
  const Heading = page ? Title : null;
  const name = <Inert text={title} />;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 font-sans text-base" id="artifact" tabIndex={-1} ref={box}>
      <header className="flex items-start gap-3">
        <KindIcon icon={artifact.icon} large />
        <div className="grid min-w-0 flex-1 gap-0.5">
          {Heading ? <Heading name={title} className="font-sans text-xl font-bold tracking-normal">{name}</Heading> : <h3 className="text-xl font-bold">{name}</h3>}
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            <Inert text={artifact.kind} />{artifact.version && <code>{versionSaid(artifact.version)}</code>}
            {artifact.place && !artifact.title.includes(artifact.place) && <span className="wrap-anywhere"><Inert text={artifact.place} /></span>}
            {artifact.readAt && <span>read <When at={artifact.readAt} /></span>}
          </p>
        </div>
        <span className="flex shrink-0 gap-1">
          <Button variant="ghost" size="icon" aria-label="Look again" disabled={look.busy || kind?.agreedAt === undefined} focusableWhenDisabled onClick={lookAgain}><Again className={look.busy ? "animate-spin motion-reduce:animate-none" : ""} /></Button>
          {artifact.link && <Button variant="ghost" size="icon" aria-label="Open it outside" onClick={() => open(artifact.link)}><Outside /></Button>}
        </span>
      </header>
      <Place id="artifact" />
      {page && <h2 className="sr-only">All about it</h2>}
      <Trouble of={artifact} />
      {kind?.agreedAt === undefined && <KindRests kind={kind} name={artifact.kind} />}
      {artifact.placeBefore !== undefined && artifact.place !== undefined && <Moved artifact={artifact} place={artifact.place} was={artifact.placeBefore} />}
      {here && !here.confirmed && <Confirm link={here} artifact={artifact} />}
      {unsure.map((one) => <Unsure key={one.id} action={one} of={of(one.action)} kind={kind} ask={ask} open={open} />)}
      {drafts.map((one) => <Draft key={one.id} draft={one} artifact={artifact} action={of(one.action)} ask={ask} />)}
      {mine && mine.held.length > 0 && <Held at={mine} artifact={artifact} task={task} />}

      <Fields of={fields} />

      {kind && artifact.panel && <Panel artifact={artifact} kind={kind} asks={asks} />}

      <Happened artifact={artifact} kind={kind} open={open} newest={newest} of={of} again={kind?.agreedAt === undefined || artifact.state === "gone" ? undefined : ask} />
      {artifact.entries.length > 0 && (
        <More title={<>What people wrote there <span className="font-normal text-muted-foreground">({artifact.entries.length}{artifact.more && " of more"})</span></>}>{() => (
          <ul className="grid w-full list-none gap-3">{artifact.entries.map((one) => <li key={one.id}><Entry entry={one} open={open} /></li>)}</ul>
        )}</More>
      )}
      {here?.confirmed && kind && <Wants link={here} kind={kind} artifact={artifact} task={task} />}
      {can.length > 0 && (
        <Part name="What you can do">
          {listed.length > 0 ? doing(listed) : <p className="text-muted-foreground">Nothing now.</p>}
          {listed.length < can.length && <More title={<>Not possible now <span className="font-normal text-muted-foreground">({can.length - listed.length})</span></>}>{() => doing(can.filter((one) => !listed.includes(one)))}</More>}
        </Part>
      )}
      <div className="grid justify-items-start gap-1">
        {notes && <More title={<>Leave a note for the worker of <Inert text={notes.name} /></>}>{() => <Note phase={notes} task={task} />}</More>}
        <Button variant="link" className="px-0" onClick={beginTask}>Begin another task about this</Button>
      </div>
      {here && <More title="Take it off this task">{() => <Leave link={here} artifact={artifact} task={task} />}</More>}

      {kind && <AskToAct artifact={artifact} kind={kind} question={question && { ...question, action: of(question.action.name) ?? question.action }} close={() => ask(undefined)} tell={(says) => setCame({ key: says + Date.now(), at: "happened", says })} />}
      {kind && <ChooseWhoMay about={choosing && { artifact, kind, action: of(choosing.name) ?? choosing, projectId: task.projectId, taskId: task.id }} close={() => choose(undefined)} />}
      <OpenLink url={link} close={() => open(undefined)} />
      <OutOfSight came={came} asks={[
        ...unsure.map(({ id }) => ({ key: id, at: `unsure-${id}` })),
        ...drafts.map(({ id }) => ({ key: id, at: `draft-${id}` })),
        ...(mine?.held ?? []).map(({ id }) => ({ key: `news ${id}`, at: `held-${mine!.linkId}` })),
      ]} />
    </div>
  );
}

/** Something that came while the owner was on this page. `at` is the heading where it stands. */
interface Came { key: string; at: string; says?: string }

/** Leads to what came in a part of the page that is out of sight, so the page never has to move by itself. A question goes before what became of an action. */
function OutOfSight({ asks, came }: { asks: Came[]; came: Came | undefined }) {
  const [seen, setSeen] = useState(() => new Set(asks.map(({ key }) => key)));
  const [hidden, setHidden] = useState<{ key: string; title: string }>();
  const next = [...asks, ...(came ? [came] : [])].find(({ key }) => !seen.has(key));
  const { key, at } = next ?? {};
  useEffect(() => {
    const heading = at === undefined ? null : document.getElementById(at);
    if (key === undefined || !heading) return undefined;
    const watch = new IntersectionObserver((all) => {
      if (all.at(-1)!.isIntersecting) setSeen((before) => new Set(before).add(key));
      else setHidden({ key, title: heading.textContent });
    });
    watch.observe(heading);
    return () => watch.disconnect();
  }, [key, at]);
  const now = next && hidden?.key === key ? { ...next, title: next.says ?? hidden!.title } : undefined;
  // It can go by itself, as after an answer in another window. A finger on its way must not reach what is beneath it.
  const [line, setLine] = useState(now);
  if (now && !line) setLine(now);
  const over = line !== undefined && line.key !== now?.key;
  useEffect(() => {
    if (!over) return undefined;
    const timer = setTimeout(() => setLine(undefined), 700);
    return () => clearTimeout(timer);
  }, [over]);
  if (!line) return null;
  return (
    <div role="status" className={cn(cardVariants({ tone: line.says === undefined ? "needs" : "calm" }), "sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5 shadow-pop")}>
      <p className="line-clamp-2 min-w-0 wrap-anywhere"><Inert text={line.title} /></p>
      <Button variant="outline" disabled={over} focusableWhenDisabled onClick={() => document.getElementById(line.at)?.focus()}>{line.says === undefined ? "Show the question" : "Show what happened"}</Button>
    </div>
  );
}

/** What the owner lets happen at one place could be forbidden at the other one. */
function Moved({ artifact, place, was }: { artifact: Artifact; place: string; was: string }) {
  const change = useChange();
  const shown = useShown({ place, byItself: artifact.byItself ?? [] }, { place: "where it is", byItself: actsChanged });
  return (
    <section className={cardVariants({ tone: "needs" })} aria-label="It is somewhere else now">
      <p><b className="font-semibold">It was in <Inert text={was} />, and now it is in <Inert text={place} />.</b> Until you say that this is right, nobody but you can trigger anything here because of what you chose for everywhere or for a place.</p>
      <ActsThen of={artifact.byItself ?? []} />
      <Act change={change} shown={shown} onAct={({ place: seen, byItself }) => void change.send<Artifact, ConfirmPlace>(`${paths.artifact(artifact.id)}/place`, { place: seen, byItself }, { say: "What you chose for this place counts now", shows: paths.read.artifact(artifact.id), focus: "artifact" })}>This is right</Act>
    </section>
  );
}

/** So many fields are in sight. A kind puts what matters first. */
const FACTS = 6;

/** What Orchard knows, in its own hand. A panel can add to it and never hide it. */
function Fields({ of }: { of: ArtifactField[] }) {
  const [all, setAll] = useState(of.length <= FACTS + 2);
  return (
    <div className="grid justify-items-start gap-1">
      <dl className="grid w-full grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] overflow-clip rounded-lg border border-border" aria-label="How it is now">
        {(all ? of : of.slice(0, FACTS)).map((field) => (
          <div key={field.name} className="-mr-px -mb-px grid content-start gap-0.5 border-r border-b border-border px-3 py-2">
            <dt className="text-xs font-normal text-muted-foreground"><Inert text={field.title} /></dt>
            <dd className="grid font-semibold"><FieldValue field={field} /></dd>
          </div>
        ))}
      </dl>
      {of.length > FACTS + 2 && <Button variant="link" className="px-0" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${of.length}`}</Button>}
    </div>
  );
}

function Part({ name, children }: { name: ReactNode; children: ReactNode }) {
  return <section className="grid grid-cols-[minmax(0,1fr)] gap-2"><h3 className="text-lg font-semibold">{name}</h3>{children}</section>;
}

/** The program of this kind does not run, so nothing here gets newer. */
function KindRests({ kind, name }: { kind: Kind | undefined; name: string }) {
  return (
    <p className="note"><b>{kind ? <>The files of “<Inert text={name} />” wait for your yes.</> : <>The kind “<Inert text={name} />” is not there any more.</>}</b> Nothing here gets newer until then. {kind && <a href={href(["kinds"])}>Look at its files</a>}</p>
  );
}

/** Every address outside is a stranger's. The owner reads the whole of it and opens it themselves. */
function OpenLink({ url, close }: { url: string | undefined; close: () => void }) {
  return (
    <Dialog open={url !== undefined} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Open this outside of Orchard?</DialogTitle>
          <DialogDescription render={<p />}>It opens in a new tab.</DialogDescription>
        </DialogHeader>
        <p className="rounded-md bg-muted px-3 py-2.5 font-mono text-sm wrap-anywhere"><Inert text={url ?? ""} /></p>
        {url !== undefined && /^https?:\/\//.test(url) && <DialogFooter className="justify-start"><a href={url} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants(), "no-underline")} onClick={() => setTimeout(close)}>Open it</a></DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

/** What can happen without another tap as soon as rules of the owner count for it. The tap that links it is a yes to that. */
export function ActsThen({ of }: { of: WillAct[] }) {
  if (!of.length) return null;
  return <p><b className="font-semibold"><Inert text={actsThen(of)} /></b></p>;
}

export const actsChanged = (was: WillAct[], now: WillAct[]) => (actsMore(was, now) ? "what your rules do by themselves" : undefined);

/** An agent linked it, or Orchard did for one that the owner opened or that an action made. Until the owner says yes, no rule counts for it. */
function Confirm({ link, artifact }: { link: ArtifactLink; artifact: Artifact }) {
  const from = link.madeBy;
  const change = useChange();
  const shown = useShown({ number: link.number, role: link.role, wants: link.wants, phaseId: link.phaseId, byItself: link.byItself ?? [] }, { number: "how it is linked", role: "its role", wants: "what the task hears", phaseId: "the phase", byItself: actsChanged });
  return (
    <section className={cardVariants()} aria-label="A link that you did not make">
      <p>{from ? <><b className="font-semibold"><Quote text={from.action} /> made this</b> at <a href={href(["tasks", link.taskId], { artifact: from.artifactId })}><Inert text={from.artifact} /></a>, so Orchard linked it.</> : <><b className="font-semibold">{link.by === "owner" ? "Orchard" : link.by === "lead" ? "The Lead" : "A worker"} linked this</b> as <Quote text={link.role} />.</>} Your rules do not count for it before you say that it belongs here.</p>
      <ActsThen of={link.byItself ?? []} />
      <Act change={change} shown={shown} onAct={({ number, role, wants, phaseId, byItself }) => void change.send<Artifact, ChangeLink>(paths.link(link.id), { number, role, wants, byItself, ...(phaseId !== undefined && { phaseId }) }, { say: "It belongs to this task", shows: paths.read.artifact(artifact.id) })}>It belongs here</Act>
    </section>
  );
}

/** Tells the Host once what stood on this page, and keeps for this visit what was new when it opened. */
function useSeen({ id, unseen, news }: Artifact): number {
  const host = useHost();
  const { online } = useStatus();
  const newest = news[0]?.id;
  // What came of an action through Orchard is never unseen.
  const [before] = useState(() => (unseen === 0 ? newest ?? 0 : news.filter(({ actionId }) => actionId === undefined)[unseen]?.id ?? 0));
  const said = useRef(0);
  useEffect(() => {
    if (!unseen || !online || newest === undefined || newest <= said.current) return undefined;
    const tell = () => {
      if (document.hidden) return;
      said.current = newest;
      void host.change<Artifact, SeeNews>(`${paths.artifact(id)}/seen`, { newest }, paths.read.artifact(id)).then(({ kind }) => { if (kind === "ignored" || kind === "unknown") said.current = 0; });
    };
    // Whoever only passes by has read nothing.
    const timer = setTimeout(tell, 1200);
    document.addEventListener("visibilitychange", tell);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", tell); };
  }, [host, id, unseen, online, newest]);
  return before;
}

export function Entry({ entry: { by, byId, text, place, at, sort, link, edited, ours, olderVersion }, open }: { entry: ArtifactEntry; open?: (url: string) => void }) {
  return (
    <div className="grid gap-1 border-l-3 border-input pl-3">
      <p className="flex flex-wrap gap-x-2 text-sm text-muted-foreground">
        <b className="font-semibold text-foreground">{by ? <Inert text={by} /> : "Somebody"}</b>{by && byId && by !== byId && <span>(<Inert text={byId} />)</span>}<Inert text={sort} />{place && <code className="wrap-anywhere"><Inert text={place} /></code>}{at && <When at={at} />}{edited && <span>edited</span>}{ours && <span>through Orchard</span>}{olderVersion && <span>about <code>{versionSaid(olderVersion)}</code>, an older version</span>}
      </p>
      <p className="whitespace-pre-wrap wrap-anywhere"><Inert text={text} /></p>
      {link && open && <button type="button" className="link min-h-6 justify-self-start text-sm touch:min-h-touch" onClick={() => open(link)}>Open it there<span className="sr-only">: <Inert text={by ?? sort} /></span></button>}
    </div>
  );
}

const ofVersion = ({ is, version }: ArtifactNews) => is !== undefined && is === version;

const changed = (news: ArtifactNews) => {
  const { was, is } = news;
  if (was === undefined || is === undefined) return undefined;
  const said = (one: string | number | boolean) => (ofVersion(news) ? versionSaid(String(one)) : valueSaid(undefined, one));
  return `${said(was)} → ${said(is)}`;
};

type Line = { key: string; at: string; news: ArtifactNews[]; action?: ArtifactAction };
const AT_FIRST = 4;
/** An action that ends goes up to where it ended, and is news there. */
const stands = ({ key, at }: Line) => `${key} ${at}`;

/** One change is one line: an action with what came of it, or else what one reading found. What somebody wrote stands alone. */
function linesOf({ news, actions }: Artifact): Line[] {
  const lines = new Map<string, Line>(actions.filter(({ state }) => state !== "asks").map((action) => [action.id, { key: action.id, at: action.endedAt ?? action.decidedAt ?? action.at, action, news: [] }]));
  for (const one of news) {
    const key = one.actionId ?? (one.entry ? `n${one.id}` : `r${one.reading}`);
    const line = lines.get(key);
    if (line) line.news.push(one);
    else lines.set(key, { key, at: one.at, news: [one] });
  }
  return [...lines.values()].sort((a, b) => b.at.localeCompare(a.at));
}

/** What happened outside and what Orchard did there, with whose yes it was. */
function Happened({ artifact, kind, open, newest, of, again }: { artifact: Artifact; kind: Kind | undefined; open: (url: string) => void; newest: number; of: (name: string) => KindAction | undefined; again: ((question: Question) => void) | undefined }) {
  const lines = linesOf(artifact);
  // A line that was shown stays while the page is open. The browser holds the page still by a line in sight, and lets go if that one goes.
  const [folded, setFolded] = useState(() => new Set(lines.slice(AT_FIRST).map(stands)));
  const earlier = lines.filter((line) => folded.has(stands(line)));
  const last = lines.find(({ action }) => action)?.action;
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h3 id="happened" tabIndex={-1} className="text-lg font-semibold">What happened</h3>
      {artifact.beganAgainAt && <p className="text-sm text-muted-foreground">Its kind changed <When at={artifact.beganAgainAt} />, so Orchard compares anew since then. What happened right before is missing.</p>}
      {lines.length === 0 ? <p className="text-muted-foreground">Nothing since it was linked.</p> : (
        <ol className="grid list-none gap-3">
          {lines.filter((line) => !earlier.includes(line)).map(({ key, at, news, action }) => {
            const fresh = news.some(({ id, actionId }) => actionId === undefined && id > newest);
            const versions = news.filter(ofVersion);
            // How a request ended stands in its own line already.
            const others = news.filter((one) => !ofVersion(one) && !(action && one.request));
            const said = others.length || action ? others : versions;
            return (
              <li key={key} className="grid grid-cols-[.5rem_minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1">
                <span aria-hidden="true" className={cn("size-2 rounded-full", action ? toneOf(action) : fresh ? "bg-working" : "bg-border")} />
                <div className="grid min-w-0 gap-1">
                  {action && <Did action={action} of={of(action.action)} artifact={artifact} kind={kind} open={open} again={action === last ? again : undefined} />}
                  {said.map((one, i) => (
                    <p key={one.id} className={action ? "text-sm text-muted-foreground" : undefined}>
                      <span className={action ? undefined : "font-semibold"}><Inert text={one.says} /></span>
                      {fresh && i === 0 && <span className="ml-2 rounded-full bg-working-soft px-1.75 text-xs font-semibold text-working">New</span>}
                      {one.request?.outcome !== undefined && <span className="text-muted-foreground"> · <Inert text={outcomeSaid(one.request.outcome, kind)} /></span>}
                      {!ofVersion(one) && changed(one) && <span className="text-muted-foreground"> · <Inert text={changed(one)!} /></span>}
                    </p>
                  ))}
                  {news.map(({ id, entry }) => entry && <p key={id} className="line-clamp-2 text-muted-foreground">{entry.by && <><Inert text={entry.by} />: </>}<Quote text={entry.text} /></p>)}
                  {versions.some(changed) && <More title={<span className="text-sm font-normal">Its version</span>}>{() => versions.map((one) => <p key={one.id} className="text-sm"><Inert text={one.says} />: <code><Inert text={changed(one)!} /></code></p>)}</More>}
                </div>
                <span className="text-sm text-muted-foreground"><When at={at} /></span>
              </li>
            );
          })}
        </ol>
      )}
      {earlier.length > 0 && <Button variant="outline" className="justify-self-start" onClick={() => setFolded(new Set(earlier.slice(20).map(stands)))}>Show {Math.min(20, earlier.length)} earlier</Button>}
    </section>
  );
}

const ENDED: Record<Exclude<ArtifactAction["state"], "asks">, string> = {
  running: "is at work", asked: "was asked for", did: "", refused: "was refused", unsure: "may have happened", did_not: "did not happen", declined: "was dismissed", outdated: "was not sent in time",
};

/** Blue as long as somebody is at work on it, and green only for what happened. */
const toneOf = ({ state, request }: ArtifactAction): string => (state === "did" || request?.state === "happened" ? "bg-primary" : state === "asked" && (request?.state === "asked" || request?.state === "running") ? "bg-working" : "bg-destructive");

function Did({ action, of, artifact, kind, open, again }: { action: ArtifactAction; of: KindAction | undefined; artifact: Artifact; kind: Kind | undefined; open: (url: string) => void; again: ((question: Question) => void) | undefined }) {
  const { state, title, says, why } = action;
  const request = state === "asked" ? action.request : undefined;
  const by = state === "did" || state === "asked" || state === "unsure" || state === "running" ? allowedBy(action) : "";
  const input = inputSaid(action.input, of, artifact);
  return (
    <>
      <p><b className="font-semibold"><Inert text={title} /></b> {request ? <Inert text={requestSaid(request)} /> : ENDED[state as keyof typeof ENDED]} {by && <span className="text-muted-foreground">{by}</span>}{state === "running" && <span className="text-working"> …</span>}</p>
      {says && <p className={request && "text-sm text-muted-foreground"}><Inert text={says} /></p>}
      {request && <CameOf request={request} kind={kind} version={action.version} open={open} />}
      {(state === "outdated" || state === "refused") && why && <p className="text-muted-foreground"><Inert text={why} /></p>}
      {action.rule && <p className="text-sm text-muted-foreground">Your rule: <Inert text={action.rule} /></p>}
      {input && state !== "did" && <p className="line-clamp-2 text-sm text-muted-foreground"><Inert text={input} /></p>}
      {/* Often only the version was another one. What the owner wrote for it is not lost. */}
      {of && again && !action.rule && impossible(of, artifact) === undefined && (state === "refused" || state === "outdated" || state === "did_not" || (request?.state === "failed" && !isOpen(action))) && <button type="button" className="link min-h-6 justify-self-start text-sm touch:min-h-touch" onClick={() => again({ action: of, input: action.input, from: "you", after: action.id })}>Try it again…</button>}
    </>
  );
}

/** Words of others go to no agent before the owner read them. */
function Held({ at: { linkId, held, asksAgain }, artifact, task }: { at: TaskArtifact; artifact: Artifact; task: Task }) {
  const change = useChange();
  const ids = held.map(({ id }) => id);
  const shown = useShown({ ids }, { ids: "what somebody wrote there" });
  const over = task.phaseDetails.every(isFinished);
  const people = [...new Map(held.flatMap(({ entry }) => (entry?.byId ? [[entry.byId, entry.by ?? entry.byId] as const] : [])))];
  const handle = (send: boolean) => ({ ids: news }: { ids: number[] }) => void change.send<Artifact, HandleNews>(`${paths.link(linkId)}/news`, { news, send }, { say: send ? "The next agent gets it" : "Nobody gets it", shows: paths.read.artifact(artifact.id), focus: "artifact" });
  return (
    <section className={cardVariants({ tone: "needs" })} aria-labelledby={`held-${linkId}`}>
      <div className="grid gap-0.5">
        <h3 id={`held-${linkId}`} tabIndex={-1} className="text-lg font-semibold">{over ? "News for you" : "Should an agent read this?"}</h3>
        <p className="text-sm text-muted-foreground">{over ? "Every phase is finished, so this comes to you." : asksAgain ? "Ten times in a row this went on by itself, so Orchard asks you again." : "Somebody else wrote it. An agent reads it as information, and only if you send it."}</p>
      </div>
      <ul className="grid list-none gap-3">{held.map((news) => <li key={news.id}>{news.entry ? <Entry entry={news.entry} /> : <p><Inert text={news.says} /></p>}</li>)}</ul>
      <div className="flex flex-wrap items-start gap-2.5">
        {!over && <Act change={change} shown={shown} look="go" onAct={handle(true)}>Send it to the agent</Act>}
        <Act change={change} shown={shown} onAct={handle(false)}>{over ? "I read it" : "Nobody needs it"}</Act>
      </div>
      {!over && people.length > 0 && <More title="Send it without asking next time">{() => people.map(([id, name]) => <Trust key={id} kindId={artifact.kindId} person={id} name={name} />)}</More>}
    </section>
  );
}

export function Trust({ kindId, person, name, chosen = false }: { kindId: string; person: string | undefined; name: string; chosen?: boolean }) {
  const change = useChange();
  const shown = useShown({ person }, { person: "who it is" });
  // Anybody can choose the name of somebody else, but not their account.
  const who = person !== undefined && person !== name && <span className="font-normal text-muted-foreground"> (<Inert text={person} />)</span>;
  return (
    <Act change={change} shown={shown} onAct={() => void change.send<Kinds, ChoosePerson>(`${paths.kind(kindId)}/people`, { ...(person !== undefined && { person, name }), choose: !chosen }, { say: chosen ? `What ${name} writes waits for you again` : `What ${name} writes goes to agents from now on`, shows: paths.read.kinds })}>
      {chosen ? "Ask me again about" : "Always send what comes from"} <Inert text={name} />{who}
    </Act>
  );
}

const HOWS: How[] = ["wake", "batch", "observe"];

/** What the task hears of it. */
function Wants({ link, kind, artifact, task }: { link: ArtifactLink; kind: Kind; artifact: Artifact; task: Task }) {
  const now = Object.fromEntries(kind.events.map(({ name, suggests }) => [name, link.wants.find((one) => one.event === name)?.how ?? suggests])) as Record<string, How>;
  const key = `wants ${link.id}`;
  const [kept, keep] = useDraft<Record<string, How>>(key);
  const chosen = kept ?? now;
  const change = useChange();
  const shown = useShown({ number: link.number, role: link.role, phaseId: link.phaseId }, { number: "what the task hears", role: "its role", phaseId: "the phase" });
  const phase = task.phaseDetails.find(({ id }) => id === link.phaseId);
  const wakes = kind.events.filter(({ name }) => now[name] === "wake").map(({ says }) => says);
  if (!kind.events.length) return null;
  return (
    <Part name="What the task hears">
      <p>{waitsNow(task, artifact.id) ?? (wakes.length ? <>An agent that waits goes on with <Inert text={list([...wakes.slice(0, 3).map((one) => `“${one}”`), ...(wakes.length > 3 ? [`${wakes.length - 3} more`] : [])])} />.</> : "Nothing of it wakes an agent.")} {phase && <>It goes only to <Inert text={phase.name} />.</>}</p>
      <More title="Choose for each">{() => (
        <>
          <ul className="grid w-full list-none divide-y divide-border">
            {kind.events.map(({ name, says }) => (
              <li key={name} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-1.5">
                <span><Inert text={says} /></span>
                <select aria-label={says} className="w-auto" value={chosen[name]} onChange={(e) => keep({ ...chosen, [name]: e.target.value as How })}>{HOWS.map((how) => <option key={how} value={how}>{howWord[how]}</option>)}</select>
              </li>
            ))}
          </ul>
          {!same(chosen, now) && <Act change={change} shown={shown} onAct={({ number, role, phaseId }) => void change.send<Artifact, ChangeLink>(paths.link(link.id), {
            number, role, wants: kind.events.map(({ name }) => ({ event: name, how: chosen[name]! })), ...(phaseId !== undefined && { phaseId }),
          }, { say: "The task hears it like this from now on", shows: paths.read.artifact(artifact.id), sent: key })}>Save</Act>}
        </>
      )}</More>
    </Part>
  );
}

function waitsNow(task: Task, id: string): ReactNode {
  const phase = task.phaseDetails.find((one) => one.waitsFor && !one.waitsFor.ended && one.waitsFor.on.some(({ artifactId }) => artifactId === id));
  if (!phase?.waitsFor) return undefined;
  return <><b className="font-semibold"><Inert text={phase.name} /> waits for this</b>, until <When at={phase.waitsFor.until} /> at the latest.</>;
}

/** What a phase waits for, in the overview of its task. */
export function PhaseWaits({ phase }: { phase: Phase }) {
  const { waitsFor } = phase;
  if (!waitsFor) return null;
  const { on, until, endsAt, ended, needsTap } = waitsFor;
  return (
    <div className="note" role="status">
      <p>{ended ? <Inert text={ended} /> : <><b><Inert text={phase.name} /> waits for {list(on.map(({ title }) => `“${title}”`))}.</b> {endsAt ? <>News came, and the wait ends <When at={endsAt} />.</> : <>It ends <When at={until} /> in any case.</>}</>}</p>
      {needsTap && <p><Inert text={needsTap} /></p>}
    </div>
  );
}

function Leave({ link, artifact, task }: { link: ArtifactLink; artifact: Artifact; task: Task }) {
  const change = useChange();
  const shown = useShown({ number: link.number }, { number: "how it is linked" });
  return (
    <>
      <p>Nothing changes outside. The task hears nothing of it any more, and what waits for its agent goes.</p>
      <Act change={change} shown={shown} look="stop" onAct={({ number }) => void change.send<Artifact, Unlink>(`${paths.link(link.id)}/unlink`, { number }, {
        say: `“${artifact.title}” is off this task`, next: () => { location.hash = href(["tasks", task.id]).slice(1); }, focus: "artifacts",
      })}>Take it off</Act>
    </>
  );
}

