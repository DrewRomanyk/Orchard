import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import * as paths from "../api/paths.ts";
import { together } from "../api/host.ts";
import type { Account, Lead, LeadMessage, Paused } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Textarea } from "../components/textarea.tsx";
import { Inert, Said } from "../text/Text.tsx";
import { Missing, Title, WaitPage, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useChange, useDraft, useHost, useRead, VoiceContext } from "../ui/use.ts";
import { accountName } from "../ui/words.ts";
import { ToLead, waiting, type ToldLead } from "./LeadRun.tsx";
import { atBeginning, joinMessages, MOST, overlaps, prepend } from "./leadHistory.ts";
import { useAccounts } from "./Limit.tsx";


/** Where the owner and the Lead of a project write to each other. What the Lead writes is a word and decides nothing. */
export function LeadTalkPage({ id }: { id: string }) {
  const [projects, talk] = [useRead(paths.read.projects), useRead(paths.read.leadTalk(id))];
  const accounts = useAccounts().value;
  return (
    <WaitPage of={together({ projects, talk })} name="project">
      {({ projects, talk }) => {
        const project = projects.find((one) => one.id === id);
        if (!project) return <Missing title="This project does not exist" />;
        const { lead } = project;
        return (
          <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
            <div className="grid gap-1">
              <p className="text-sm"><a className="text-primary" href={href(["projects", id])}><Inert text={project.name} /></a></p>
              <Title name={`The Lead of ${project.name}`} className="font-sans text-xl font-bold tracking-normal">The Lead of <Inert text={project.name} /></Title>
              {lead && <Now lead={lead} accounts={accounts} project={id} />}
            </div>
            <Messages key={id} project={id} talk={talk} accounts={accounts} working={lead?.status === "working"} />
            {lead ? <Write project={id} paused={project.paused} lead={lead} talk={talk} />
              : <p>This project has no Lead. <a className="text-primary" href={href(["projects", id])}>Choose one on the project’s page</a>, and then you can write to it.</p>}
            <End ready={accounts !== undefined} />
          </div>
        );
      }}
    </WaitPage>
  );
}

/** The newest message and the field are what one comes for. After that only the owner moves the page. */
function End({ ready }: { ready: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { end.current!.scrollIntoView({ block: "end" }); }, [ready]);
  return <div ref={end} className="scroll-mb-16" />;
}

function Now({ lead, accounts, project }: { lead: Lead; accounts: Account[] | undefined; project: string }) {
  return (
    <p className="text-muted-foreground">
      {lead.status === "working" ? <span className="font-semibold text-working">At work</span> : "Not at work"}. Its account is <Inert text={accountName(accounts, lead.accountId)} />.{" "}
      <a className="text-primary" href={href(["projects", project])}>Its log and its settings</a>
    </p>
  );
}

function Messages({ project, talk, accounts, working }: { project: string; talk: LeadMessage[]; accounts: Account[] | undefined; working: boolean }) {
  const host = useHost();
  const [history, setHistory] = useState(talk);
  const [status, setStatus] = useState<"idle" | "loading" | "beginning">("idle");
  const [failed, setFailed] = useState(false);
  const older = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const beginning = useRef<HTMLParagraphElement>(null);
  const anchor = useRef<{ row: Element; top: number; focus: boolean } | null>(null);
  const live = useRef(talk);
  const generation = useRef(0);
  // Keep messages that a new arrival pushes out of the live window.
  useLayoutEffect(() => {
    if (!overlaps(live.current, talk)) {
      generation.current++;
      setStatus("idle");
      setFailed(false);
      anchor.current = null;
    }
    live.current = talk;
    setHistory(previous => joinMessages(previous, talk));
  }, [talk]);
  useLayoutEffect(() => {
    const saved = anchor.current;
    if (!saved) return;
    anchor.current = null;
    if (saved.focus) beginning.current?.focus({ preventScroll: true });
    window.scrollBy(0, saved.row.getBoundingClientRect().top - saved.top);
  }, [status]);

  async function load(button: HTMLButtonElement) {
    const first = history[0];
    if (!first || status === "loading") return;
    // What stands above the messages changes its height with each step, and they stay where they are.
    const hold = (focus: boolean) => {
      const row = older.current?.firstElementChild ?? log.current;
      if (row) anchor.current = { row, top: row.getBoundingClientRect().top, focus };
    };
    hold(false);
    setFailed(false);
    setStatus("loading");
    const started = generation.current;
    const page = await host.before(paths.read.leadTalk(project), first.n);
    // A disjoint refresh invalidates the cursor of an outstanding request.
    if (started !== generation.current) return;
    hold(page !== undefined && document.activeElement === button);
    if (!page) {
      setFailed(true);
      setStatus("idle");
      return;
    }
    setHistory(previous => prepend(previous, page));
    setStatus(atBeginning(page) ? "beginning" : "idle");
  }

  // Only the live messages are refreshed. Of the others, no more is known than an answer, which stays.
  const render = (one: LeadMessage, current: boolean) => one.from === "lead" ? (
        <Said key={one.n} by={`The Lead, with ${accountName(accounts, one.by)}`}>
          <p><Inert text={one.text} /></p>
          <p className="text-sm text-muted-foreground"><When at={one.at} /></p>
        </Said>
      ) : (
        <div key={one.n} role="group" aria-label="You" className="grid max-w-[85%] gap-1.5 justify-self-end rounded-lg border border-border bg-hover px-3.5 py-2.5">
          <p><Inert text={one.text} /></p>
          <p className="text-sm text-muted-foreground"><When at={one.at} />{(current || one.state === "answered") && stateOf(one, working)}</p>
        </div>);

  const past = history.slice(0, -talk.length);
  return <>
    {status === "beginning" ? (
      <p ref={beginning} tabIndex={-1}>This is the beginning of the conversation.</p>
    ) : history.length >= MOST && (
      <div>
        <Button type="button" variant="outline" size="sm" focusableWhenDisabled disabled={status === "loading"}
          onClick={event => void load(event.currentTarget)}>{status === "loading" ? "Loading older messages…" : "Load older messages"}</Button>
        {failed && <p role="alert">Could not load older messages.</p>}
      </div>
    )}
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {past.length > 0 && (
        <div ref={older} role="group" aria-label="Older messages" className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {past.map((one) => render(one, false))}
        </div>
      )}
      <div ref={log} role="log" aria-label="What you and the Lead wrote" className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {talk.map((one) => render(one, true))}
      </div>
    </div>
  </>;
}

function stateOf({ state }: LeadMessage, working: boolean): string {
  if (state === "with_lead") return ". The Lead has read it.";
  if (state === "waits") return working ? ". The Lead has not read it yet." : ". It waits until you start the Lead.";
  return state === "answered" ? ". Answered." : "";
}

const FIELD = "to-lead";

function Write({ project, paused, lead, talk }: { project: string; paused: Paused | undefined; lead: Lead; talk: LeadMessage[] }) {
  const key = `lead ${project}`;
  const [text = "", set] = useDraft<string>(key);
  const [told, tell] = useDraft<ToldLead>(`${key} sent`);
  const change = useChange(undefined, true);
  const { troubles } = useContext(VoiceContext);
  const field = useRef<HTMLTextAreaElement>(null);
  // The answer to a tap can be lost. What it wrote is then in the conversation, and nothing is left to send.
  const arrived = told !== undefined && !change.busy && talk.some(({ n, from, text }) => from === "owner" && n > told.newest && text === told.text);
  useEffect(() => {
    if (!arrived) return;
    set(undefined);
    tell(undefined);
    troubles.set(undefined);
  }, [arrived, set, tell, troubles]);
  // A message that comes in above does not push away what the owner is writing.
  useLayoutEffect(() => {
    if (document.activeElement === field.current) field.current?.scrollIntoView({ block: "nearest" });
  }, [talk]);
  const waits = lead.status === "working" ? 0 : waiting(talk).length;
  return (
    <section aria-label="Write to the Lead" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2 border-t border-border pt-4">
      <label htmlFor={FIELD} className="font-semibold">Give the Lead work, or ask it something</label>
      <Textarea ref={field} id={FIELD} rows={3} className="scroll-mb-32" disabled={change.busy || told !== undefined} value={text} onChange={(event) => set(event.target.value || undefined)} />
      {told !== undefined && !change.busy && <p>It is not known whether this arrived. If you send it again, it does not arrive twice.</p>}
      {waits > 0 && !told && <p>{waits === 1 ? "Your message above has" : `${waits} of your messages above have`} no answer yet. The Lead gets {waits === 1 ? "it" : "them"} as soon as you start it, also without more words.</p>}
      <ToLead project={project} paused={paused} lead={lead} talk={talk} written={{ text, key, told, tell }} focus={FIELD} change={change} />
    </section>
  );
}
