import type { ReactNode } from "react";
import type { Changes, Phase, Task } from "../api/types.ts";
import { PanelLink } from "../frame/SidePanel.tsx";
import { OneName } from "../text/Text.tsx";
import { menuOf } from "./more.tsx";
import { short } from "./words.ts";

type Step = Pick<Phase, "id" | "taskId">;
export type Comparison = { phase: Step; since?: string | undefined; proposal?: string | undefined };
export type Target = { from: string; to: string; file?: string; proposal?: string } | { sent: string };

/** Keep old commit and try addresses readable. Git refs cannot contain "~".
 * A file also pins both ends: an aside ref and a draft pull request may move. */
export function comparisonOf({ taskId, id }: Step, of: string, since?: string, target?: Target) {
  const version = since === undefined ? of : since + ".." + of;
  return `changes.${taskId}.${id}.${version}` + (target ? "~" + JSON.stringify(target) : "");
}

export function readComparison(address: string) {
  const split = address.indexOf("~");
  const range = (split < 0 ? address : address.slice(0, split)).split("..");
  if (range.length > 2 || range.some((one) => !one)) return;
  const version = { of: range.at(-1)!, since: range.length === 2 ? range[0] : undefined };
  if (split < 0) return { ...version, target: undefined };
  try {
    const pinned = JSON.parse(address.slice(split + 1));
    if (JSON.stringify(pinned) !== address.slice(split + 1)) return;
    const { from, to, file, proposal, sent } = pinned;
    const text = (one: unknown) => typeof one === "string" && one.length > 0;
    if (text(sent) && Object.keys(pinned).length === 1) return { ...version, target: { sent } as Target };
    if (Object.keys(pinned).some((key) => !["from", "to", "file", "proposal"].includes(key)) || ![from, to].every(text) || (file !== undefined && !text(file)) || (proposal !== undefined && !text(proposal))) return;
    return { ...version, target: { from, to, file, proposal } as Target };
  } catch { return; }
}

export function ExactLink({ panel, children }: { panel: string; children: ReactNode }) {
  return <PanelLink panel={panel} {...menuOf(panel)} className="min-w-0 text-primary underline-offset-2 hover:underline touch:max-w-full touch:min-h-touch touch:content-center touch:in-[summary,h2,h3,.font-mono]:inline-block">{children}</PanelLink>;
}

/** A local read-only step starts at the commit it reports. Its own diff is empty.
 * A pull request review instead has a comparison against the remote base. */
export function madeCommit(task: Task, phase: Phase, commit: string): Phase | undefined {
  if (!phase.readOnly || task.review) return phase;
  const reviews = task.changeReviews?.filter((one) => one.phaseId === phase.id && one.commit === commit) ?? [];
  if (reviews.length > 1) return;
  const writers = task.phaseDetails.filter((one) => one.taskId === task.id && !one.readOnly && !one.designs && one.baseCommit !== commit);
  const matches = reviews.length
    ? writers.filter((one) => one.id === reviews[0]!.madeBy)
    : writers.filter((one) => one.save?.commit === commit || one.result?.commit === commit);
  return matches.length === 1 ? matches[0] : undefined;
}

export function Commit({ task, phase, commit }: { task: Task; phase: Phase | undefined; commit: string }) {
  const by = phase && madeCommit(task, phase, commit);
  const hash = <code title={commit}>{short(commit)}</code>;
  return by ? <ExactLink panel={comparisonOf(by, commit)}>{hash}</ExactLink> : hash;
}

export function FileLink({ at, changes, path }: { at: Comparison | undefined; changes: Changes; path: string }) {
  const name = <OneName text={path} />;
  if (!at) return name;
  const { of, from, to } = changes;
  const panel = comparisonOf(at.phase, of, at.since, { from, to, file: path, ...(at.proposal && { proposal: at.proposal }) });
  return <ExactLink panel={panel}>{name}</ExactLink>;
}
