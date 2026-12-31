import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { ArtifactSummary, Project, TaskSummary, Thread } from "../api/types.ts";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLink, DropdownMenuSeparator } from "../components/dropdown-menu.tsx";
import { Popover, PopoverContent } from "../components/popover.tsx";
import { Question, QuestionTitle } from "../components/question.tsx";
import type { OpenTabs } from "../frame/Tabs.tsx";
import { afterMenu } from "../frame/SidePanel.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { inOneLine, ofArtifact } from "../ui/chips.ts";
import { closed } from "../ui/focus.ts";
import { missOf } from "../ui/moved.ts";
import { Place } from "../ui/parts.tsx";
import { href, isFull, opensElsewhere, usePlace, withPanel } from "../ui/route.ts";
import { readOf } from "../ui/tabs.ts";
import { useRead, useSay } from "../ui/use.ts";
import { ArchiveArea, useArchiving } from "./Archived.tsx";
import { leadPanel } from "./about.ts";
import { addressOf } from "./Chip.tsx";
import { Address } from "./OpenLink.tsx";
import { AT_WORK, Until, usePutAway } from "./Threads.tsx";

// The one menu of a task, a thread, a project and a chip. It allows nothing: each entry is something that the page does elsewhere,
// by the same function and with the same question.

/** What it is about, what had the tap or the key, and where it stands. */
interface At { n: number; about: string; from: HTMLElement; place: DOMRect; page: string }

/** The owner selected some of this, and wants to copy it. */
const isSelected = (one: Element): boolean => {
  const now = getSelection();
  return now !== null && !now.isCollapsed && now.containsNode(one, true);
};

/** All that takes a tap, of which one sees less. The menu begins beside it, so a second tap there closes it. */
function touched(button: HTMLElement): DOMRect {
  const { x, y, width, height } = button.getBoundingClientRect(), more = Math.max(0, 44 - height) / 2;
  return new DOMRect(x, y - more, width, height + 2 * more);
}

/**
 * Opens the menu for whatever in it says with `menuOf` what it is about. Everywhere else, in a field and on selected text the
 * browser's own one stays. A drawer needs an area of its own, with `near` for what
 * is refused there, because it hides what stands on the page.
 */
export function MenuArea({ near, tabs, children }: { near?: string; tabs?: Pick<OpenTabs, "all" | "close">; children: ReactNode }) {
  // Whoever goes to another page leaves the menu too, and whatever a tap in it still waits for.
  const here = usePlace();
  // Close others can only close the tabs that stood there when the menu opened.
  const page = tabs ? JSON.stringify([here.hash, tabs.all.map(({ key, link }) => [key, link])]) : withPanel(here.hash);
  const [at, stand] = useState<At>();
  const count = useRef(0);
  const [open, setOpen] = useState(false);
  // For good, or it would open by itself once they come back.
  if (at && at.page !== page) stand(undefined);
  const show = (event: MouseEvent | KeyboardEvent, from: HTMLElement, about: string, place: DOMRect) => {
    event.preventDefault();
    count.current++;
    stand({ n: count.current, about, from, place, page });
    setOpen(true);
  };
  const find = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>("[data-menu]") : null);
  return (
    <div className="contents"
      onContextMenu={(event) => {
        if (event.defaultPrevented) return;
        // The key for it can come once more as it goes up, and by then it is on the menu.
        if (event.target instanceof Element && event.target.closest("[role=menu]")) return event.preventDefault();
        const from = find(event.target);
        if (from && !isSelected(from)) show(event, from, from.dataset["menu"]!, new DOMRect(event.clientX, event.clientY, 0, 0));
      }}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.repeat || event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
        const from = find(event.target);
        if (from && !isSelected(from)) show(event, from, from.dataset["menu"]!, from.getBoundingClientRect());
      }}
      onClick={(event) => {
        const from = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-more]") : null;
        // The menu does not show whose it is, so a finger that went down on another row opens none.
        if (from && !missOf(from) && !event.defaultPrevented) show(event, from, from.dataset["more"]!, touched(from));
      }}>
      {children}
      {near !== undefined && <div className="absolute inset-x-2.5 bottom-2.5 z-1 empty:hidden"><Place id={near} /></div>}
      {at && (tabs ? <OfTab key={at.n} at={at} near={near} open={open} setOpen={setOpen} tabs={tabs} />
        : <Of key={at.n} at={at} near={near} open={open} setOpen={setOpen} />)}
    </div>
  );
}

interface Has { at: At; near: string | undefined; open: boolean; setOpen: (open: boolean) => void }

function Of(has: Has) {
  const { about } = has.at;
  const dot = about.indexOf("."), id = about.slice(dot + 1);
  switch (about.slice(0, dot)) {
    case "changes": return <Menu {...has} name="Changes">
      <PanelItem panel={about}>Open in the panel</PanelItem>
      <DropdownMenuLink href={withPanel(location.hash, about)} target="_blank" rel="noopener noreferrer">Open in new tab</DropdownMenuLink>
      <CopyLink address={new URL(withPanel(location.hash, about), location.href).href} close={() => has.setOpen(false)} />
    </Menu>;
    case "initiative": return <OfInitiative {...has} id={id} />;
    case "task": return <OfTask {...has} id={id} />;
    case "thread": return <OfThread {...has} id={id} />;
    case "project": return <OfProject {...has} id={id} />;
    default: return <OfArtifact {...has} of={id} />;
  }
}

function Menu({ at: { from, place }, open, setOpen, name, children }: Omit<Has, "near"> & { name: string; children: ReactNode }) {
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuContent anchor={{ getBoundingClientRect: () => place }} aria-label={plain(`Actions for ${name}`)} finalFocus={() => (from.isConnected ? from : true)}>{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Leads from a menu to a panel. */
export function PanelItem({ panel, className = "", children }: { panel: string; className?: string; children: string }) {
  return (
    <DropdownMenuLink className={className} href={withPanel(location.hash, panel)} onClick={(event) => {
      if (opensElsewhere(event)) return;
      event.preventDefault();
      afterMenu(panel);
    }}>{children}</DropdownMenuLink>
  );
}

/** The menu closes once it is copied. If the browser refuses that, the address stands there. */
function CopyLink({ address, close }: { address: string; close: () => void }) {
  const say = useSay();
  const [failed, fail] = useState(false);
  return (
    <>
      <DropdownMenuItem closeOnClick={false} onClick={async () => {
        try {
          await navigator.clipboard.writeText(address);
          say("The link is copied");
          close();
        } catch { fail(true); }
      }}>Copy link</DropdownMenuItem>
      {failed && <p role="status" className="px-2 py-1 text-sm text-muted-foreground">The browser did not let Orchard copy it: <span className="font-mono text-xs wrap-anywhere text-foreground select-all"><Inert text={address} /></span></p>}
    </>
  );
}

function OfTab({ tabs, ...has }: Has & { tabs: Pick<OpenTabs, "all" | "close"> }) {
  const here = usePlace();
  const current = useRef<typeof tabs | undefined>(tabs);
  useLayoutEffect(() => {
    current.current = tabs;
    return () => { current.current = undefined; };
  }, [tabs]);
  const tab = tabs.all.find(({ link }) => has.at.about === `tab.${link}`);
  if (!tab) return null;
  const to = withPanel(here.hash, tab.link, isFull(here));
  // Let the menu give the keyboard back to the strip before the next panel can take it.
  const close = (others = false) => void closed().then(() => {
    current.current?.close(tab.key, others);
  });
  return (
    <Menu {...has} name={tab.whole}>
      <DropdownMenuLink href={to} target="_blank" rel="noopener">Open in new tab</DropdownMenuLink>
      <CopyLink address={new URL(to, location.href).href} close={() => has.setOpen(false)} />
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => close()}>Close</DropdownMenuItem>
      <DropdownMenuItem disabled={tabs.all.length < 2} onClick={() => close(true)}>Close others</DropdownMenuItem>
    </Menu>
  );
}

function OfInitiative({ id, ...has }: Has & { id: string }) {
  const initiative = useRead(paths.read.initiatives).value?.find((one) => one.id === id);
  const at = ["initiatives", id];
  return initiative && (
    <Menu {...has} name={initiative.name}>
      <DropdownMenuLink href={href(at)}>Open</DropdownMenuLink>
      <CopyLink address={addressOf(at)} close={() => has.setOpen(false)} />
    </Menu>
  );
}

function OfTask({ id, ...has }: Has & { id: string }) {
  const task: TaskSummary | undefined = useRead(paths.read.allTasks).value?.find((one) => one.id === id);
  const lead = useRead(paths.read.projects).value?.find((one) => one.id === task?.projectId)?.lead;
  const at = ["tasks", id];
  return task && (
    <Menu {...has} name={task.title}>
      <DropdownMenuLink href={href(at)}>Open</DropdownMenuLink>
      <PanelItem panel={`task.${id}`}>Open in the panel</PanelItem>
      {lead && <PanelItem panel={leadPanel(task.projectId, { kind: "task", taskId: id })}>Ask the Lead</PanelItem>}
      <DropdownMenuSeparator />
      <CopyLink address={addressOf(at)} close={() => has.setOpen(false)} />
    </Menu>
  );
}

function OfThread({ id, ...has }: Has & { id: string }) {
  const thread = useRead(paths.read.threads).value?.find((one) => one.id === id);
  return thread && <KnownThread {...has} thread={thread} />;
}

function KnownThread({ thread, ...has }: Has & { thread: Thread }) {
  const { id, place, until, begins } = thread;
  const { at: { from, place: where } } = has;
  // Nobody sees here what comes in meanwhile. So a tap is about how the thread stood when the menu opened, and the Host refuses if that is over.
  const [opened] = useState(thread);
  const { busy, put } = usePutAway(opened, opened.newest, has.near, thread);
  const [snoozing, snooze] = useState(false);
  const works = place === "working" || opened.place === "working", settled = place === "settled", at = ["threads", id];
  return (
    <>
      <Menu {...has} name={begins}>
        <DropdownMenuLink href={href(at)}>Open</DropdownMenuLink>
        <PanelItem panel={`thread.${id}`}>Open in the panel</PanelItem>
        <PanelItem panel={`turn.${id}`}>Turn into a task</PanelItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={works || busy} onClick={() => void closed().then(() => snooze(true))}>{place === "snoozed" ? "Snoozed…" : "Snooze…"}</DropdownMenuItem>
        {/* A row that begins to do the opposite is another row, so a tap that was meant for this one does nothing. */}
        <DropdownMenuItem key={settled ? "back" : "settle"} disabled={works || busy} onClick={() => put(undefined, !settled)}>{settled ? "Take it back" : "Settle"}</DropdownMenuItem>
        {works && <p className="px-2 pb-1 text-xs text-muted-foreground">{AT_WORK}</p>}
        <DropdownMenuSeparator />
        <CopyLink address={addressOf(at)} close={() => has.setOpen(false)} />
      </Menu>
      <Popover open={snoozing} onOpenChange={(open) => snooze(open)}>
        <PopoverContent anchor={{ getBoundingClientRect: () => where }} finalFocus={() => (from.isConnected ? from : true)} aria-label="Snooze" className="w-72 p-1.5">
          <Until thread={id} place={place} until={until} put={(on, until) => { if (put(on, until !== undefined, until)) snooze(false); }} />
        </PopoverContent>
      </Popover>
    </>
  );
}

function OfProject({ id, ...has }: Has & { id: string }) {
  const project = useRead(paths.read.projects).value?.find((one) => one.id === id);
  return project && <KnownProject {...has} project={project} />;
}

function KnownProject({ project, ...has }: Has & { project: Project }) {
  const { id, name, lead } = project;
  const { from } = has.at;
  const archiving = useArchiving(project, has.near);
  const { step } = archiving;
  const cancel = () => { archiving.cancel(""); };
  const at = ["projects", id];
  return (
    <>
      <Menu {...has} name={name}>
        <DropdownMenuLink href={href(at)}>Open</DropdownMenuLink>
        {lead && <PanelItem panel={leadPanel(id)}>Ask the Lead</PanelItem>}
        <CopyLink address={addressOf(at)} close={() => has.setOpen(false)} />
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={archiving.archive}>Archive</DropdownMenuItem>
      </Menu>
      <Question open={step !== undefined} close={cancel} instead={() => (from.isConnected ? from : null)}>
        {step !== "asks" && <QuestionTitle className="sr-only">Archive {plain(name)}</QuestionTitle>}
        <ArchiveArea project={project} back="" {...archiving} cancel={cancel} inQuestion />
      </Question>
    </>
  );
}

function OfArtifact({ of, ...has }: Has & { of: string }) {
  const [taskId, id] = readOf(of);
  const all = useRead(paths.read.artifacts).value;
  const match = all?.filter((one) => one.id === id);
  const now = match?.length === 1 ? match[0] : undefined;
  // A live refresh must not retarget an open menu under a pointer.
  const [one, keep] = useState<ArtifactSummary | undefined>(now);
  if (!one && now) keep(now);
  if (!one) return null;
  const words = ofArtifact(one), { address } = words;
  const panel = taskId && one.links.some((link) => link.taskId === taskId) ? `artifact.${of}` : undefined;
  const copy = panel ? new URL(withPanel(location.hash, panel), location.href).href : address;
  return (
    <Menu {...has} name={inOneLine(words)}>
      {panel && <PanelItem panel={panel}>Open in the panel</PanelItem>}
      {address && <><div className="max-w-64 px-2"><Address url={address} /></div><DropdownMenuLink href={address} target="_blank" rel="noopener noreferrer">Open outside</DropdownMenuLink></>}
      {copy ? <><DropdownMenuSeparator /><CopyLink address={copy} close={() => has.setOpen(false)} /></> : <p className="px-2 py-1 text-xs text-muted-foreground">It has no address outside.</p>}
    </Menu>
  );
}
