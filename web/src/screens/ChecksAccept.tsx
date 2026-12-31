import type { RefObject } from "react";
import type { CheckCommand, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { list } from "../ui/words.ts";
import { CommandLine } from "./ProjectSettings.tsx";
import { Tick } from "../components/choice.tsx";

/** Whether the line is ticked before the owner touches it. This is the only place that says so. */
export const CHECKS_ACCEPT = true;

/** Each column comes from the Host. Choose the column for the starts on screen, up to the last one. */
export function decisions({ leadByHand, checksTogether }: Pick<Task, "leadByHand" | "checksTogether">, steps: string[], starts: string[], checks: CheckCommand[] | undefined) {
  const last = steps.findLastIndex((name) => starts.includes(name));
  return steps.slice(0, last + 1).map((name, index) => {
    const next = steps[index + 1];
    const together = starts.includes(name) && next !== undefined && starts.includes(next);
    const byChecks = !!checks?.length && together && !!checksTogether?.includes(name);
    const byLead = !starts.includes(name) && !!leadByHand?.includes(name);
    return { name, byChecks, byLead };
  });
}

/**
 * What a yes that lets the checks of the pull request count says. Only a tap beside these words sends it. A pull request
 * begins as a draft, and many projects run their large checks only once it is none any more.
 */
export const RequestChecks = () => (
  <p className="text-sm text-muted-foreground">The checks on the pull request count too.</p>
);

type Choice = RefObject<HTMLDivElement | null>;

export function ChecksReminder({ choice }: { choice: Choice }) {
  const show = () => {
    const box = choice.current?.querySelector("input");
    box?.focus({ preventScroll: true });
    box?.scrollIntoView({ block: "center" });
  };
  return <button type="button" className="link justify-self-center px-1! after:inset-x-0!" onClick={show}>The checks may accept steps.</button>;
}

/** It stands beside the tap that gives it. Without a step that this is about, nothing is asked. */
export function ChecksAccept({ choice, on, set, steps, commands, busy = false }: { choice?: Choice; commands?: CheckCommand[] | undefined; on: boolean; set: (on: boolean) => void; steps: ReturnType<typeof decisions>; busy?: boolean }) {
  if (!steps.length) return null;
  const available = steps.filter((step) => step.byChecks);
  const checked = on ? available : [];
  const lead = steps.filter((step) => step.byLead);
  const other = steps.length > lead.length + checked.length;
  const names = (some: typeof steps) => <Inert text={list(some.map((one) => one.name))} />;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)]">
      {available.length > 0 && <>
        {commands && <ul className="grid min-w-0 list-none gap-1">{commands.map((check) => <li key={check.name}><CommandLine check={check} /></li>)}</ul>}
        <div ref={choice}><Tick checked={on} disabled={busy} onTick={set}>Accept a step by itself if every check passes</Tick></div>
      </>}
      <p>
        {checked.length > 0 && <>The checks may accept {names(checked)}. </>}
        {lead.length > 0 && <>The Lead may accept {names(lead)}. </>}
        {other && (checked.length || lead.length ? "You accept the other steps." : "You accept each step before the next one starts.")}
      </p>
      {checked.length > 0 && <p>If a review step finds nothing, a merge rule can act before you accept a step.</p>}
    </div>
  );
}

export function acceptedByChecks(task: Task) {
  const steps: string[] = [];
  const files = new Set<string>();
  const notices = new Set<string>();
  const tests = new Set<string>();
  let incomplete = false, unreadable = false, uncertain = false;
  for (const { name, status, result } of task.phaseDetails) {
    if (status !== "done" || result?.decision?.kind !== "accepted") continue;
    const { byChecks } = result.decision;
    if (byChecks) steps.push(name);
    if (result.requestChecks && !result.requestChecks.passed) notices.add(result.requestChecks.says);
    const recognized = byChecks?.tests ?? result.testsTouched ?? [];
    const other = result.checksTouched ?? [];
    const known = recognized.length + other.length;
    uncertain ||= !!result.checkUncertain;
    incomplete ||= !!result.filesIncomplete && known > 0;
    unreadable ||= !!result.filesIncomplete && !result.checkUncertain && !known;
    for (const test of recognized) tests.add(test);
    for (const file of other) files.add(file);
  }
  return { steps, notices: [...notices], tests: [...tests], files: [...files], incomplete, uncertain, unreadable };
}

export const ChangedTests = ({ tests }: { tests: string[] }) => <>Changed tests that Orchard recognizes: <Inert text={list(tests)} />.</>;

export function AcceptedSteps({ steps, tests, files, notices, incomplete, uncertain, unreadable }: ReturnType<typeof acceptedByChecks>) {
  return <>
    {steps.length > 0 && <p>Orchard accepted <Inert text={list(steps)} />{notices.length === 0 && " because every check passed"}.</p>}
    {notices.map((says) => <p key={says}><Inert text={says} /></p>)}
    {tests.length > 0 && <p><ChangedTests tests={tests} /></p>}
    {files.length > 0 && <p>Changed files that the checks may use: <Inert text={list(files)} />.</p>}
    {incomplete && <p>There may be more.</p>}
    {uncertain && <p>Orchard can't tell which files this check uses.</p>}
    {unreadable && <p>Orchard could not read the change.</p>}
  </>;
}
