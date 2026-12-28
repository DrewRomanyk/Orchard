import { useEffect, useRef, useState, type RefObject } from "react";
import * as paths from "../api/paths.ts";
import type { Lead, LeadMessage, Project, RefreshLead } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Again, ChevronDown } from "../components/icons.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../components/popover.tsx";
import { PanelTitle } from "../frame/SidePanel.tsx";
import { Agent } from "../talk/Agent.tsx";
import { Composer, Known, markBelow, Note, Tool, useWritten, type IsAbout } from "../talk/Composer.tsx";
import { Conversation } from "../talk/Conversation.tsx";
import { nextAs } from "../talk/models.ts";
import { Act, Wait } from "../ui/parts.tsx";
import { ProjectName } from "../ui/project.tsx";
import { go, href, swapPanel } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { DoneContext, focusOn, useChange, useRead } from "../ui/use.ts";
import { aboutSays, leadPanel, TO_LEAD, type Thing } from "./about.ts";
import { Settings } from "./Lead.tsx";
import { NotListed } from "./AgentLine.tsx";
import { toLead, Starts, theLead } from "./LeadRun.tsx";
import { useAccounts } from "./Limit.tsx";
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
            <PanelTitle name={`The Lead of ${project.name}`} end={lead && talk.value && <Refresh project={id} lead={lead} talk={talk.value} />}>The Lead of <ProjectName of={project} /></PanelTitle>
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
      <Composer to={theLead(project.id, lead)} talk={talk} written={written} id={TO_LEAD} label="Write to the Lead" placeholder="Ask the Lead…" change={change} {...toLead(project.paused, lead, account)}
        about={isAbout} done={sent} back={(was) => swap(at, was)} tools={<LeadTool project={project} lead={lead} />} />
    </>
  );
}

const REFRESH = <><Again />Refresh</>;

/** For a menu on its button. A click beside it gives the focus to the box of the page, after the button had it back. A field that got it keeps it. */
function useFocusBack(): [RefObject<HTMLButtonElement | null>, (open: boolean) => void] {
  const button = useRef<HTMLButtonElement>(null);
  return [button, (open) => {
    const now = document.activeElement;
    if (!open && (now?.id === "main" || now?.contains(button.current))) button.current?.focus({ preventScroll: true });
  }];
}

/** The Lead begins a fresh conversation. One that is at work is only stopped after the owner said so. */
function Refresh({ project, lead, talk }: { project: string; lead: Lead; talk: LeadMessage[] }) {
  const [asking, ask] = useState(false);
  const [button, closed] = useFocusBack();
  const last = talk.at(-1);
  const off = !last ? "Nothing was said yet." : last.marks.some(({ what }) => what === "refreshed") && "Nothing was said since the last time.";
  // Once open it stays, so that whoever reads it sees that the Lead ended meanwhile.
  if (lead.status !== "working" && !asking) return <Begin {...{ project, lead, talk }} off={off} />;
  return (
    <Popover open={asking} onOpenChange={ask} onOpenChangeComplete={closed}>
      <PopoverTrigger ref={button} render={<Button variant="outline" size="sm" className="touch:min-h-touch" focusableWhenDisabled disabled={!last} title={last ? TITLE : "Nothing was said yet."} />}>{REFRESH}</PopoverTrigger>
      <PopoverContent align="end" aria-label={STOPS} className="grid w-[calc(100vw-1rem)] gap-3 p-4 text-sm sm:w-96">
        <h2 className="text-base font-semibold">{STOPS}</h2>
        <p>The Lead is at work. Refreshing stops it now. Questions that it was looking at come to you. A message of yours without an answer stays, and goes to the Lead with your next tap on Send.</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" className="touch:min-h-touch" onClick={() => ask(false)}>Keep it at work</Button>
          <DoneContext value={(how) => { if (how !== "unknown") ask(false); }}><Begin {...{ project, lead, talk }} off={false} stops /></DoneContext>
        </div>
      </PopoverContent>
    </Popover>
  );
}

const STOPS = "Stop the Lead and begin a fresh conversation?";
const TITLE = "Begin a fresh conversation. What was said stays here for you.";

function Begin({ project, lead: { status, run }, talk, off, stops = false }: { project: string; lead: Lead; talk: LeadMessage[]; off: string | false; stops?: boolean }) {
  const change = useChange();
  const silent = () => undefined;
  const shown = useShown({ generation: run?.generation ?? 0, working: status === "working", newest: talk.at(-1)?.n ?? 0, mark: markBelow(talk) }, {
    // What was said stands beside it, and so does another line.
    generation: stops ? "which run of the Lead this is" : silent, newest: silent, mark: silent, working: "whether the Lead is at work",
  });
  return (
    <Act change={change} shown={shown} off={off} hush size={stops ? undefined : "sm"} look={stops ? "stop" : "plain"} title={off || TITLE} className="touch:min-h-touch" onAct={({ mark, ...was }) =>
      void change.send<LeadMessage[], RefreshLead>(`${paths.project(project)}/lead/refresh`, { ...was, ...(mark !== undefined && { mark }) }, {
        say: "The Lead begins anew with your next message", shows: paths.read.leadTalk(project), focus: TO_LEAD,
      })}>{stops ? "Stop it and refresh" : REFRESH}</Act>
  );
}

const CHANGE = "Change the Lead", CHANGING = "changing-the-lead";

/** Who answers, and how to choose another one for the project. */
export function LeadTool({ project, lead }: { project: Project; lead: Lead }) {
  const accounts = useAccounts().value;
  const account = accounts?.find((one) => one.id === lead.accountId);
  const [changing, change] = useState(false);
  const back = () => { change(false); focusOn(CHANGE); };
  const [button, closed] = useFocusBack();
  return (
    <>
      <Tool account={account}>
        <Popover onOpenChange={() => change(false)} onOpenChangeComplete={closed}>
          <PopoverTrigger ref={button} render={<Button variant="ghost" size="sm" className="min-w-0 font-normal text-muted-foreground" />}>
            <span className="sr-only">Who answers: </span>
            <span className="min-w-0 truncate">{account ? <Agent account={account} of={nextAs(lead.asks)} /> : "The Lead"}</span>
            <ChevronDown />
          </PopoverTrigger>
          <PopoverContent aria-label={changing ? CHANGE : "Who answers"} className="grid w-[calc(100vw-1rem)] grid-cols-[minmax(0,1fr)] gap-2 p-3 text-sm sm:w-96">
            {changing && accounts ? (
              <div id={CHANGING} tabIndex={-1} className="outline-none [&>.panel]:border-0 [&>.panel]:p-1"><Settings heading="h2" project={project} accounts={accounts} close={back} /></div>
            ) : (
              <>
                {account && <><Starts account={account} /><Known account={account} who="Lead" /></>}
                {accounts && <Button id={CHANGE} variant="outline" size="sm" className="justify-self-start touch:min-h-touch" onClick={() => { change(true); focusOn(CHANGING); }}>{CHANGE}</Button>}
              </>
            )}
          </PopoverContent>
        </Popover>
        {account && lead.status !== "working" && <NotListed brief account={account} asks={lead.asks} />}
      </Tool>
      {project.paused && <Note of="pause">The project is paused.</Note>}
    </>
  );
}
