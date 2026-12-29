import { cn } from "cn";
import type { ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { About, ArtifactSummary, TaskSummary, Thread } from "../api/types.ts";
import { List, Outside, Talk } from "../components/icons.tsx";
import { Glyph, ThreadGlyph } from "../frame/Glyph.tsx";
import { PanelLink } from "../frame/SidePanel.tsx";
import { statesOf, threadGroup } from "../frame/state.ts";
import { plain, type Address } from "../text/inert.ts";
import { Addresses, Inert } from "../text/Text.tsx";
import { artifactAt, besideTask, inOneLine, ofArtifact, ofTask, ofThread, ownAt, taskAt, type ChipWords } from "../ui/chips.ts";
import { menuOf, MoreAbout } from "../ui/more.tsx";
import { href, usePlace } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { stateWord, threadWord } from "../ui/words.ts";
import { KindIcon } from "./Artifact.tsx";
import { LinkOutside } from "./OpenLink.tsx";

// A thing that Orchard knows, in a few words that lead to it. All of it is what Orchard read before: nothing is asked because of a
// chip, and what somebody wrote beside an address is never part of it. Chips for people, dates and documents would each be one more
// case of `Known`, and one that is typed with @ would put the address of such a thing into the text.

/** The address of this Orchard, as it stands in a link that somebody copied. */
const here = () => location.origin + location.pathname;
export const addressOf = (path: string[]): string => here() + href(path);

const TONES = { good: "bg-done-soft text-done", bad: "bg-destructive-soft text-destructive", working: "bg-working-soft text-working" };

interface Leads { about: string; panel?: string | undefined; to?: string | undefined; icon: ReactNode; sign?: ReactNode; brief?: boolean | undefined; untitled?: boolean; className?: string | undefined }

/**
 * Nothing in it is a box of its own, or copying it would break the line. Copied it is its name with its address. How it stands
 * comes before the title, where no title can push it out of sight or look like it. For a finger all of it is higher than one sees.
 * It is cut after one line and not with `nowrap`, or a long title would widen whatever it stands in.
 * Its widths are important, because the page of a design takes that of everything in it away.
 */
function Chip({ of, about, panel, to, icon, sign, brief = false, untitled = brief, className }: Leads & { of: ChipWords }) {
  const { name, title, state, address } = of;
  const says = plain(inOneLine(of));
  const looks = "group/chip relative inline-block max-w-full! align-middle text-foreground no-underline touch:max-w-[calc(100%-1.5rem)]! touch:after:absolute touch:after:-inset-y-2.5 touch:after:inset-x-0";
  const body = (
    <span className="[display:-webkit-inline-box] [-webkit-box-orient:vertical] max-w-full! overflow-hidden whitespace-normal [-webkit-line-clamp:1] rounded-md border border-border bg-background px-1.5 align-middle text-sm leading-5.5 font-medium group-hover/chip:bg-hover [&_.inert]:whitespace-normal! group-aria-[current]/chip:bg-accent [&_svg]:inline-block [&_svg]:size-3.5 [&_svg]:align-[-.15em]">
      <span aria-hidden="true" className="mr-1">{icon}</span><Inert text={name} />
      {address !== undefined && <span aria-hidden="true" className="-mr-px inline-block w-px overflow-hidden align-bottom whitespace-pre"> ({address})</span>}
      {state && <span data-state="" className={cn("ml-1.5 inline-block rounded-full text-xs font-semibold select-none", sign ? "" : cn("px-1.5 py-px", state.tone ? TONES[state.tone] : "bg-muted text-muted-foreground"))}>{sign}{sign && " "}<Inert text={state.word} /></span>}
      {title !== undefined && !untitled && <span className="ml-1.5 font-normal select-none"><Inert text={title} /></span>}
    </span>
  );
  const all = { ...menuOf(about), "aria-label": says, title: says, className: looks };
  return (
    <span data-chip="" className={cn("inline-block max-w-full! whitespace-nowrap align-middle", !brief && "touch:my-2.5", className)}>
      {panel !== undefined ? <PanelLink {...all} panel={panel}>{body}</PanelLink>
        : to !== undefined ? <a {...all} href={to}>{body}</a>
        : address !== undefined ? <LinkOutside {...all} url={address}>{body}</LinkOutside> : body}
      <MoreAbout about={about} name={says} className="relative size-6 align-middle touch:after:absolute touch:after:-inset-y-2.5 touch:after:-right-2.5 touch:after:-left-0" />
    </span>
  );
}

interface Looks { brief?: boolean; className?: string }

/** `near` is the task that it is shown for. */
export function ArtifactChip({ of, near, ...looks }: { of: ArtifactSummary; near?: string | undefined } & Looks) {
  const panel = besideTask(of, near);
  return <Chip of={ofArtifact(of)} about={panel ?? `artifact..${of.id}`} panel={panel} icon={panel === undefined ? <Outside /> : <KindIcon icon={of.icon} />} {...looks} />;
}

export function TaskChip({ of, ...looks }: { of: TaskSummary } & Looks) {
  const inbox = useRead(paths.read.inbox).value;
  const { path } = usePlace();
  const state = inbox && statesOf([of], inbox.items).get(of.id)!;
  const at = ["tasks", of.id];
  return <Chip of={{ ...ofTask(of, addressOf(at)), ...(state && { state: { word: stateWord[state] } }) }} about={`task.${of.id}`} {...(path[1] === of.id ? { to: href(at) } : { panel: `task.${of.id}` })} icon={<List />} sign={state && <Glyph state={state} />} {...looks} />;
}

export function ThreadChip({ of, ...looks }: { of: Thread } & Looks) {
  const { path } = usePlace();
  const needs = useRead(paths.read.inbox).value?.threads;
  const group = threadGroup(of, needs);
  const word = (needs?.includes(of.id) && of.waits === undefined ? "Needs you" : threadWord(of))
    ?? { yours: undefined, working: "Working", waiting: "Waiting", snoozed: "Snoozed", settled: "Settled" }[group];
  const at = ["threads", of.id];
  return <Chip of={{ ...ofThread(of, addressOf(at)), ...(word !== undefined && { state: { word } }) }} about={`thread.${of.id}`} {...(path[1] === of.id ? { to: href(at) } : { panel: `thread.${of.id}` })} icon={<Talk />} sign={<ThreadGlyph thread={of} needs={needs} />} untitled {...looks} />;
}

/** What Orchard knows at this address, as a chip, or else `raw`. */
function Known({ of: { url, label }, raw }: { of: Address; raw: ReactNode }): ReactNode {
  const own = ownAt(url, here());
  const artifacts = useRead(own ? undefined : paths.read.artifacts).value;
  const tasks = useRead(own?.is === "task" ? paths.read.allTasks : undefined).value;
  const threads = useRead(own?.is === "thread" ? paths.read.threads : undefined).value;
  const [artifact, task, thread] = [artifacts && artifactAt(url, artifacts), own && tasks && taskAt(own.id, tasks), own && threads?.find(({ id }) => id === own.id)];
  const chip = artifact ? <ArtifactChip of={artifact} /> : task ? <TaskChip of={task} /> : thread && <ThreadChip of={thread} />;
  if (!chip) return raw;
  const words = artifact ? ofArtifact(artifact) : task ? ofTask(task, "") : ofThread(thread!, "");
  // What the author called it stands before it as their words, unless the chip says the same.
  const same = label === undefined || [url, words.name, words.title, `${words.name}: ${words.title}`, `${words.name} ${words.title}`].includes(label.trim());
  return <>{!same && <><Inert text={label} /> </>}{chip}</>;
}

/** In here an address that Orchard knows is a chip. For a conversation and a design. */
export const WithChips = ({ children }: { children: ReactNode }) => <Addresses value={Known}>{children}</Addresses>;

/** A thread that a message brought along. `else` is there until it is known, and for one that Orchard does not list. */
export function ThreadNamed({ id, else: other }: { id: string; else: ReactNode }) {
  const one = useRead(paths.read.threads).value?.find((thread) => thread.id === id);
  return one ? <ThreadChip of={one} /> : other;
}

/** The task or the thing in it that a message to the Lead is about. A question and a result have no chip. */
export function AboutChip({ about: { kind, taskId, id }, else: other }: { about: About; else: ReactNode }) {
  const tasks = useRead(kind === "task" ? paths.read.allTasks : undefined).value, artifacts = useRead(kind === "artifact" ? paths.read.artifacts : undefined).value;
  const [task, artifact] = [tasks?.find((one) => one.id === taskId), artifacts?.find((one) => one.id === id)];
  return task ? <TaskChip of={task} /> : artifact ? <ArtifactChip of={artifact} near={taskId} /> : other;
}
