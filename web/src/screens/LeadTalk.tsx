import { useEffect, useId, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Agent, Lead, LeadMessage, Project, RefreshLead, SetLead } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Again } from "../components/icons.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../components/popover.tsx";
import { PanelTitle } from "../frame/SidePanel.tsx";
import { Composer, Known, markBelow, Note, Tool, useWritten, type IsAbout } from "../talk/Composer.tsx";
import { Conversation } from "../talk/Conversation.tsx";
import { Act, Place, Wait } from "../ui/parts.tsx";
import { ProjectName } from "../ui/project.tsx";
import { useFocusBack } from "../ui/focus.ts";
import { go, href, swapPanel } from "../ui/route.ts";
import { same, useShown } from "../ui/shown.ts";
import { DoneContext, focusOn, useChange, useHost, useRead, useSending, useStatus } from "../ui/use.ts";
import { isGoingOn } from "../ui/words.ts";
import { aboutSays, leadPanel, TO_LEAD, type Thing } from "./about.ts";
import { Settings } from "./Lead.tsx";
import { MayGo, NotListed } from "./AgentLine.tsx";
import { sentAsks } from "./Asks.tsx";
import { notReady } from "./facts.ts";
import { useToLead, Starts, theLead } from "./LeadRun.tsx";
import { isListed } from "./picking.ts";
import { hasLimits } from "./whatIsLeft.ts";
import { useAccounts } from "./Limit.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { ListsWait } from "./Proposal.tsx";
import { ToTheLead } from "./ToLead.tsx";

// Where the owner and the Lead of a project write to each other, beside any page. What the Lead writes is a word and decides nothing.

/** It had a page of its own, and that address still leads to the conversation. */
export function ToLeadPanel({ id }: { id: string }) {
  useEffect(() => go(href(["projects", id], { panel: leadPanel(id) }), { replace: true }), [id]);
  return null;
}

/** `about` is what the owner opened it from. */
export function LeadPanel({ id, about }: { id: string; about: Thing | undefined }) {
  const talk = useRead(paths.read.leadTalk(id));
  const accounts = useAccounts().value;
  return (
    <Wait of={useRead(paths.read.projects)} what="the Lead">
      {(projects) => {
        const project = projects.find((one) => one.id === id);
        if (!project) return <PanelTitle name="Not found">This project does not exist</PanelTitle>;
        const { lead } = project;
        return (
          <div className="flex grow flex-col">
            <PanelTitle name={`The Lead of ${project.name}`} end={lead && talk.value && <Fresh project={id} lead={lead} talk={talk.value} />}>The Lead of <ProjectName of={project} /></PanelTitle>
            <div className="mx-auto flex w-full max-w-[calc(var(--col-reading)+2rem)] flex-1 flex-col px-4 pt-3">
              <Wait of={talk} what="what was said">
                {(talk) => (
                  <Conversation to={theLead(id, lead)} talk={talk} accounts={accounts} project={id} foot={
                    <>
                      <ListsWait project={id} />
                      {lead ? <Reply project={project} lead={lead} talk={talk} about={about} />
                        : <First project={project} />}
                    </>
                  } />
                )}
              </Wait>
            </div>
          </div>
        );
      }}
    </Wait>
  );
}

/** Without a Lead the first words choose it. */
function First({ project }: { project: Project }) {
  const written = useWritten(`lead ${project.id}`);
  return <ToTheLead id={TO_LEAD} where={{ project }} label="Write to the Lead" without="Write your message first." written={written} next={() => focusOn(TO_LEAD)} />;
}

function Reply({ project, lead, talk, about }: { project: Project; lead: Lead; talk: LeadMessage[]; about: Thing | undefined }) {
  const written = useWritten(`lead ${project.id}`);
  const change = useChange(undefined, true);
  const account = useAccounts().value?.find((one) => one.id === lead.accountId);
  const rests = useToLead(project.paused, lead, account);
  const task = useRead(about && paths.read.task(about.taskId));
  const says = about && task.value && aboutSays(task.value, about);
  // Else a message would go without it, and nobody had said so.
  const gone = about !== undefined && says === undefined && (task.value !== undefined || task.refusal !== undefined);
  const at = leadPanel(project.id, about);
  const [opened, open] = useState<string>();
  useEffect(() => {
    // Words can stand there already, and the owner goes on behind them.
    const field = document.getElementById(TO_LEAD);
    if (field instanceof HTMLTextAreaElement && field !== document.activeElement) field.setSelectionRange(field.value.length, field.value.length);
    // The panel was opened for this, or once more from something else.
    if (document.activeElement?.matches("[data-panel]") || opened !== undefined && opened !== at) focusOn(TO_LEAD);
    open(at);
  }, [at]);
  const swap = (from: string, to?: Thing) => swapPanel(from, leadPanel(project.id, to));
  const isAbout: IsAbout | undefined = about && { of: about, says, gone, take: () => swap(at) };
  // What was opened since stays, because its message is still to come.
  const sent = (was: Thing | undefined) => { if (was || gone) swap(was ? leadPanel(project.id, was) : at); };
  return (
    <>
      {gone && <p className="note">What you opened this from is not there any more, so the Lead gets only your words.</p>}
      <Composer to={theLead(project.id, lead)} talk={talk} written={written} id={TO_LEAD} label="Write to the Lead" placeholder="Ask the Lead…" change={change} {...rests}
        about={isAbout} done={sent} back={(was) => swap(at, was)} tools={<LeadTool project={project} lead={lead} />} />
    </>
  );
}

const FRESH = "Start fresh";

/** Another Lead takes over, who remembers nothing of what was said. So a tap says that first, and only the one in its menu does it. */
function Fresh({ project, lead, talk }: { project: string; lead: Lead; talk: LeadMessage[] }) {
  const [asking, ask] = useState(false);
  const [button, closed] = useFocusBack();
  const last = talk.at(-1);
  const off = !last ? "Nothing was said yet." : last.marks.some(({ what }) => what === "refreshed") && "Nothing was said since the last time.";
  const works = lead.status === "working";
  // Once open it stays, so that whoever reads it sees what changed meanwhile.
  const closes = off !== false && !works && !asking;
  return (
    <Popover open={asking} onOpenChange={ask} onOpenChangeComplete={closed}>
      <PopoverTrigger ref={button} render={<Button variant="outline" size="sm" className="shrink-0 touch:min-h-touch" focusableWhenDisabled disabled={closes} title={closes ? off : "Begin with a new Lead. It asks first."} />}><Again />{FRESH}</PopoverTrigger>
      <PopoverContent align="end" aria-label="Start fresh with a new Lead?" className="grid w-[calc(100vw-1rem)] gap-3 p-4 text-sm sm:w-96">
        <h2 className="text-base font-semibold">Start fresh with a new Lead?</h2>
        <p>It reads the project again. What was said here stays for you to read, but the new Lead does not remember it.</p>
        {works && <p>The Lead is at work, and this stops it now. Questions that it was looking at come to you. A message of yours without an answer goes to the new Lead with your next tap on Send.</p>}
        {!works && isGoingOn(lead.run) && <p>You interrupted the Lead, and it is about to go on with your words. This keeps it from that. Questions that it was looking at come to you. Your words go to the new Lead with your next tap on Send.</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" className="touch:min-h-touch" onClick={() => ask(false)}>Keep this Lead</Button>
          <DoneContext value={(how) => { if (how !== "unknown") ask(false); }}><Begin {...{ project, lead, talk, off, works }} /></DoneContext>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Begin({ project, lead: { run }, talk, off, works }: { project: string; lead: Lead; talk: LeadMessage[]; off: string | false; works: boolean }) {
  const change = useChange();
  const silent = () => undefined;
  const shown = useShown({ generation: run?.generation ?? 0, working: works, newest: talk.at(-1)?.n ?? 0, mark: markBelow(talk) }, {
    // What was said stands beside it, and so does another line.
    generation: works ? "which run of the Lead this is" : silent, newest: silent, mark: silent, working: "whether the Lead is at work",
  });
  return (
    <Act change={change} shown={shown} off={!works && off} look={works ? "stop" : "go"} className="touch:min-h-touch" onAct={({ mark, ...was }) =>
      void change.send<LeadMessage[], RefreshLead>(`${paths.project(project)}/lead/refresh`, { ...was, ...(mark !== undefined && { mark }) }, {
        say: "A new Lead begins with your next message", shows: paths.read.leadTalk(project), focus: TO_LEAD,
      })}>{FRESH}</Act>
  );
}

/**
 * Who answers, and how to choose another one for the project. With another model the same account pays and nothing new is permitted,
 * so the tap on it is enough. Everything else is asked first, right here.
 */
export const LeadTool = (of: { project: Project; lead: Lead }) => <Choosing key={of.project.id} {...of} />;

function Choosing({ project, lead }: { project: Project; lead: Lead }) {
  // A form and the panel beside it can both have one.
  const [who, question] = [useId(), useId()];
  const accounts = useAccounts().value;
  const account = accounts?.find((one) => one.id === lead.accountId);
  const change = useChange(who);
  const host = useHost();
  const { online } = useStatus();
  // What the owner took from the list and did not agree to yet. Null is nobody.
  const [asked, ask] = useState<Agent | null>();
  const now: Agent = { accountId: lead.accountId, ...sentAsks(lead) };
  const path = `${paths.project(project.id)}/lead`;
  // Also while the question below is on its way, because nothing may be taken from the list meanwhile.
  const saving = useSending(path);
  const offered = useRead(now.asks && account && hasLimits(account) && (account.available || account.limit !== undefined) ? paths.read.models(account.id) : undefined).value;
  // The Host starts nothing by itself with what the tool does not list. So whatever is taken in its place lets questions start it again.
  const wakes = lead.startsItself && !isListed(now.asks ?? {}, offered);
  const later = (next: Agent | null) => { ask(next); focusOn(question); };
  const pick = (next: Agent, effort?: true) => {
    if (saving) return undefined;
    const isHere = next.accountId === lead.accountId;
    // The list does not know every effort. So the model that is there already would come without the one that the owner chose.
    if (same(next, now) || !effort && !wakes && isHere && next.asks?.model === now.asks?.model) return ask(undefined);
    // The tool would choose how much effort, which can cost more, and the owner tapped only on a model.
    const loses = !effort && now.asks?.effort !== undefined && next.asks?.effort === undefined;
    // With an account that is not ready, or without an answer from Orchard, the question says why, and saves nothing.
    if (!isHere || loses || wakes || !online || account && notReady(account) !== undefined) return later(next);
    ask(undefined);
    return void change.send<Project, SetLead>(path, {
      accountId: next.accountId, startsItself: lead.startsItself, ...sentAsks(next), was: { ...now, startsItself: lead.startsItself },
      ...(lead.status === "working" && lead.run && { working: lead.run.generation }),
    }, { say: lead.status === "working" ? "Lead saved. The one at work goes on with what it has." : "Lead saved",
      // Else a tap back would look like what is there already.
      done: (answer) => { host.renew(paths.read.projects, (all) => all.map((one) => (one.id === answer.id ? answer : one))); },
    });
  };
  return (
    <>
      <Tool account={account}>
        {accounts ? (
          <ModelPicker id={who} quiet setting saves="A tap saves it for the whole project, from the next run on." disabled={saving || !online} called="Who answers" none="The Lead" accounts={accounts} chosen={now} onPick={pick} whyNot={notReady} alone={lead.startsItself}
            others={[{ title: "Nobody", says: "Every question comes straight to you.", chosen: false, onPick: () => later(null) }]}>
            {account && <><Starts account={account} /><Known account={account} who="Lead" /></>}
            {account && lead.startsItself && lead.asks?.model !== undefined && <MayGo name={account.name} />}
            <p className="text-muted-foreground">{!lead.startsItself ? "It starts only when you tap." : account && (account.starts === "ask" || account.budget === "not_set") ? "It is set to start by itself when a worker asks, but its account does not allow that yet." : "It is set to start by itself when a worker asks."} <a className="text-primary" href={href(["projects", project.id, "settings"])}>Change that in the project’s settings</a>.</p>
          </ModelPicker>
        ) : <span>The accounts have not loaded.</span>}
        {saving && <span>Saving…</span>}
        {account && lead.status !== "working" && <NotListed brief account={account} asks={lead.asks} />}
      </Tool>
      {project.paused && <Note of="pause">The project is paused.</Note>}
      <div className="basis-full empty:hidden"><Place id={who} /></div>
      {asked !== undefined && accounts && (
        <div id={question} tabIndex={-1} className="basis-full text-foreground outline-none [&>.panel]:border-0 [&>.panel]:bg-transparent [&>.panel]:p-2"><Settings key={JSON.stringify(asked)} asked={asked} place={who} project={project} accounts={accounts} close={() => { ask(undefined); focusOn(who); }} /></div>
      )}
    </>
  );
}
