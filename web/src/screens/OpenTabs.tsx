import { useLayoutEffect, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Account, InboxItem, Phase, Task } from "../api/types.ts";
import { Bolt, Changed, Check, List, Page, SidePanel, Thing, ToTask } from "../components/icons.tsx";
import { Glyph, threadSign } from "../frame/Glyph.tsx";
import { leadIs } from "../frame/state.ts";
import type { OpenTab, OpenTabs } from "../frame/Tabs.tsx";
import { useWork, type Work } from "../frame/Sidebar.tsx";
import { ToolSign } from "../talk/ToolSign.tsx";
import { readComparison } from "../ui/comparison.tsx";
import { textAt } from "../ui/design.ts";
import { readAcceptsPanel, readFlowPanel } from "../ui/flow.ts";
import { thingWord, whatItIs } from "../ui/kinds.ts";
import { sharing, tabWith, threadName } from "../ui/phases.ts";
import { closeInto, closePanel, hasLeft, leavesWithStep, passBy, toTab, type Place } from "../ui/route.ts";
import { tabsAt, useTabs } from "../ui/settings.ts";
import { neighbour, numberOf, readOf, scopeOf, tabOf, withTab } from "../ui/tabs.ts";
import { useRead, useReads } from "../ui/use.ts";
import { isRunning } from "../ui/words.ts";
import { KindIcon } from "./Artifact.tsx";
import { DOES } from "./OnTask.tsx";
import { checksOn, CheckSign, saidOf, signOf } from "./Shown.tsx";

// What is open at the right, as tabs with a short name, a sign of what it is and how it stands. To open or to close one decides
// nothing and starts nothing.

/** The kinds of panels that are about a task, whose ID stands first in their address. */
const OF_TASK = ["talk", "changes", "checks", "task", "phase", "artifact", "brief", "design", "do"];

/** What is open beside this page. `link` is the one that is seen, and `known` says whether an address that was kept still opens something. */
export function useOpenTabs({ path }: Place, link: string | undefined, known: (at: string) => boolean): OpenTabs | undefined {
  const scope = scopeOf(path);
  const [kept, keep] = useTabs(scope);
  const open = kept.filter(known);
  const seen = link === undefined ? [] : withTab(open, link);
  const ids = [...new Set(seen.flatMap((at) => { const [kind = "", id] = at.split("."); return OF_TASK.includes(kind) && id ? [id] : []; }))];
  const tasks = useReads(ids.map(paths.read.task));
  const taskOf = (id: string) => tasks[ids.indexOf(id)]?.value;
  const keyOf = (at: string) => tabWith(at, taskOf);
  const work = useWork();
  // Only for the logos in the tabs, so a page without them does not ask for it.
  const accounts = useRead(link === undefined ? undefined : paths.read.accounts).value;
  useLayoutEffect(() => {
    const closed = hasLeft();
    const rest = open.filter((at) => !closed.includes(tabOf(at)));
    keep(link === undefined ? rest : withTab(rest, link, keyOf));
  }, [scope, link]);
  useLayoutEffect(() => passBy(({ path, query }, leaving) => {
    const at = query.get("panel");
    if (at === null || !known(at)) return false;
    const there = tabsAt(scopeOf(path)).filter((one) => !leaving.includes(tabOf(one)));
    if (there.some((one) => keyOf(one) === keyOf(at))) return false;
    // Without the task nobody knows whether one that is open shares its agent.
    const [kind, id = ""] = at.split(".");
    return kind !== "talk" || taskOf(id) !== undefined || !there.some((one) => one.startsWith(`talk.${id}.`));
  }));
  if (link === undefined) return undefined;
  const about = { taskOf, accounts, work, here: path[0] === "tasks" ? path[1] : undefined };
  const all = withTab(open, link, keyOf).map((at): OpenTab => ({ key: keyOf(at), link: at, ...faceOf(at, about) }));
  const [keys, at] = [all.map(({ key }) => key), keyOf(link)];
  return {
    all, at,
    show: (key) => { const one = all.find((tab) => tab.key === key); if (one && key !== at) toTab(one.link); },
    close: (key, others = false) => {
      if (!keys.includes(key)) return;
      const removes = (one: string) => (keyOf(one) === key) !== others;
      if (!removes(link)) return keep(open.filter((one) => !removes(one)));
      leavesWithStep([link, ...open.filter(removes)]);
      const next = all.find((tab) => tab.key === (others ? key : neighbour(keys, key)));
      return next ? closeInto(next.link) : closePanel();
    },
  };
}

interface Around { taskOf: (id: string) => Task | undefined; accounts: Account[] | undefined; work: Pick<Work, "projects" | "inbox" | "threads">; here: string | undefined }
type Face = Omit<OpenTab, "key" | "link">;

/** How something stands. Only the Host's inbox says that it needs the owner. */
const SIGNS = {
  needs: { sign: <Glyph state="start" />, says: "needs you" }, working: { sign: <Glyph state="working" />, says: "working" },
  done: { sign: <Glyph state="done" />, says: "done" }, waiting: { sign: <Glyph state="waiting" />, says: "waiting" },
};

const plainIcon = (Icon: typeof Thing) => <Icon className="size-4 shrink-0" />;

/** While what it is about still loads, a tab has the name of its kind. */
function faceOf(link: string, { taskOf, accounts, work, here }: Around): Face {
  const [kind = "", ...of] = link.split(".");
  const toolOf = (id: string | undefined): ReactNode => <ToolSign kind={accounts?.find((one) => one.id === id)?.kind} />;
  const needs = (fits: (item: InboxItem) => boolean) => work.inbox?.items.some((item) => item.section === "needs_you" && fits(item)) === true;
  const task = OF_TASK.includes(kind) ? taskOf(of[0] ?? "") : undefined;
  const phase = task?.phaseDetails.find(({ id }) => id === of[1]);
  // On the page of another task, or of none, it says whose it is.
  const whose = task && task.id !== here ? `: ${task.title}` : "";
  switch (kind) {
    case "lead": {
      const project = work.projects?.find(({ id }) => id === of[0]);
      const is = leadIs(work, of[0] ?? "");
      return { name: "Lead", more: project?.name, whole: project ? `The Lead of ${project.name}` : "The Lead", icon: toolOf(project?.lead?.accountId), ...(is && SIGNS[is]) };
    }
    case "talk": {
      if (!task || !phase) return { name: "Thread", whole: "Thread", icon: toolOf(undefined) };
      const steps = sharing(task, phase);
      const name = threadName(task, phase);
      return { name, more: whose ? task.title : phase.name, whole: `Thread of ${name}${whose}`, icon: toolOf(phase.run?.accountId), ...standingOf(steps, needs) };
    }
    case "changes": {
      const target = readComparison(of.slice(2).join("."))?.target;
      const file = target && "file" in target ? target.file : undefined;
      return { name: file?.split("/").at(-1) || "Changes", more: phase?.name, whole: `${file ?? "Changes"}${phase ? ` of ${phase.name}` : ""}${whose}`, icon: plainIcon(Changed) };
    }
    case "checks": {
      const on = phase && checksAt(phase, of[2]);
      return { name: "Checks", more: phase?.name, whole: `Checks${phase ? ` of ${phase.name}` : ""}${whose}`, icon: plainIcon(List), ...on };
    }
    case "brief":
    case "design": {
      const text = task && textAt(task, kind);
      const name = (text?.word ?? kind) === "design" ? "Design" : "Brief";
      const asks = kind === "brief" ? "accept_brief" : "approve_design";
      return { name, more: task?.title, whole: `${name}${whose}`, icon: plainIcon(Page), ...(text && SIGNS[needs((item) => item.kind === asks && item.taskId === task.id) ? "needs" : text.yes && text.yes.revision === text.newest?.number ? "done" : "waiting"]) };
    }
    case "artifact": {
      const [, id] = readOf(of.join("."));
      const one = task?.artifacts.find(({ artifact }) => artifact.id === id)?.artifact;
      if (!one) return { name: "Artifact", whole: "Artifact", icon: <KindIcon icon={undefined} /> };
      const is = needs((item) => item.artifactId === id && (item.kind !== "news" || item.taskId === task?.id)) ? "needs" : one.steps.length > 0 && one.steps.every(({ reached }) => reached) ? "done" : undefined;
      return {
        name: (one.icon === "pull_request" ? numberOf(one.link) : undefined) ?? thingWord(one), more: one.title, whole: [whatItIs(one), one.title].filter(Boolean).join(" ") + whose, icon: <KindIcon icon={one.icon} />,
        ...(one.state === "gone" ? { sign: <Glyph state="dropped" />, says: "it is gone" } : is && SIGNS[is]),
      };
    }
    case "task": return { name: "Task", more: task?.title, whole: `About this task${whose}`, icon: plainIcon(SidePanel) };
    case "phase": return { name: "Decision", whole: `Decision${whose}`, icon: plainIcon(Check), ...(phase && needs(({ phaseId }) => phaseId === phase.id) && SIGNS.needs) };
    case "do": {
      const [, what = "", step] = of;
      const name = Object.hasOwn(DOES, what) ? DOES[what]! : "Task";
      const about = task?.phaseDetails.find(({ id }) => id === step)?.name;
      return { name, more: about, whole: `${[name, about].filter(Boolean).join(" ")}${whose}`, icon: plainIcon(Bolt) };
    }
    case "log": {
      const begins = work.threads?.find(({ id }) => id === of.join("."))?.begins;
      return { name: "Log", more: begins, whole: `The log of its runs${begins ? `: ${begins}` : ""}`, icon: plainIcon(List) };
    }
    case "flow": {
      const part = readFlowPanel(of.join("."))?.part;
      const name = !part || part.is === "step" ? "Step" : part.is === "phase" ? "Phase" : "Brief";
      return { name, whole: part && part.is !== "design" ? `${name} ${part.name}` : name, icon: plainIcon(List) };
    }
    case "accepts": {
      const project = work.projects?.find(({ id }) => id === readAcceptsPanel(of.join("."))?.project)?.name;
      return { name: "Who accepts", more: project, whole: `Who accepts results${project ? ` in ${project}` : ""}`, icon: plainIcon(Check) };
    }
    case "turn": return { name: "New task", whole: "New task from this thread", icon: plainIcon(ToTask) };
    case "action": return { name: "Action", whole: "Action", icon: plainIcon(Bolt) };
    case "thread": {
      const thread = work.threads?.find(({ id }) => id === of.join("."));
      if (!thread) return { name: "Thread", whole: "Thread", icon: toolOf(undefined) };
      const { sign, word } = threadSign(thread, work.inbox?.threads);
      return { name: "Thread", more: thread.begins, whole: `Thread: ${thread.begins}`, icon: toolOf(thread.run.accountId), sign, says: word.toLowerCase() };
    }
    default: return { name: "Panel", whole: "Panel", icon: plainIcon(Thing) };
  }
}

/** What an agent is at, over all steps that it does in one thread. */
function standingOf(steps: Phase[], needs: (fits: (item: InboxItem) => boolean) => boolean) {
  if (needs(({ phaseId }) => steps.some(({ id }) => id === phaseId))) return SIGNS.needs;
  if (steps.some(isRunning)) return SIGNS.working;
  return steps.every(({ status }) => status === "done" || status === "left_out") ? SIGNS.done : SIGNS.waiting;
}

/** The checks of this commit, or of the newest work, in one sign: the worst that somebody has to know. */
function checksAt(phase: Phase, of: string | undefined): Pick<OpenTab, "sign" | "says"> | undefined {
  const commit = of || (phase.save ?? phase.result)?.commit;
  const on = commit === undefined ? undefined : checksOn(commit, phase);
  const state = (["fail", "running", "unknown", "cancelled", "waiting", "skipped", "pass"] as const).find((one) => on?.all.some((check) => check.state === one));
  return state && { sign: <CheckSign state={signOf(state, on?.then)} />, says: saidOf(state, on?.then).toLowerCase() };
}
