import { type ReactNode, useMemo, useRef, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Plugin, RunsNow, TakeBackYes } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Wait } from "../ui/parts.tsx";
import { ProjectName } from "../ui/project.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useHandsOver, useRead } from "../ui/use.ts";
import { oneWorker, Worker } from "./Pause.tsx";

// The owner takes back their yes to a plugin or to one of its accounts. It is the plugin that has to end
// what works there, so nothing here says that it has ended.

/** `at` is when they said yes. `of` says which kind it is, and is the start of the ID of its heading. */
export interface Yes {
  of: "plugin" | "account";
  id: string;
  name: string;
  at: string;
}

/** What goes with it, for the owner who decides. */
const ENDS = {
  plugin: "From your tap on nothing starts on any of its accounts, and Orchard does not run it for anything else than to end what works there. The plugin and its accounts then count as new: you read and confirm everything again before Orchard uses them. Its folder and its sign-in stay as they are.",
  account: "From your tap on nothing starts on it. It then counts as new: you read and confirm everything again before Orchard uses it.",
};

/** The way to it, which is quiet, and then the card that asks. */
export function TakeBack({ yes }: { yes: Yes }) {
  const [asked, setAsked] = useState(false);
  const open = `ask-back-${yes.of}-${yes.id}`;
  return asked
    ? <Ask yes={yes} cancel={() => { setAsked(false); focusOn(open); }} />
    : <Button id={open} variant="outline" className="justify-self-start font-sans" onClick={() => { setAsked(true); focusOn(`back-${yes.of}-${yes.id}`); }}><span>Take back your yes to <Inert text={yes.name} /></span></Button>;
}

function Ask({ yes, cancel }: { yes: Yes; cancel: () => void }) {
  const { of, id, name, at } = yes;
  const path = paths[of](id);
  const read = useRead(paths.read.atWork(of, id));
  const change = useChange();
  const box = useRef<HTMLElement>(null);
  const heading = `${of}-${id}`;
  // The card can also go because it happened in another window. Without a yes there is no way to it left.
  const after = useMemo(() => [`ask-back-${heading}`, heading], [heading]);
  useHandsOver(box, after);
  // In its row an account stands below a heading of the page, and in its card a plugin one deeper.
  const Heading = of === "plugin" ? "h4" : "h3";
  const running = read.value ?? [];
  const shown = useShown(read.value && { at, running: read.value }, {
    at: "your yes",
    // One that ended takes nothing from what the owner read.
    running: (was, now) => (now.some((worker) => !was.some((seen) => oneWorker(seen) === oneWorker(worker))) ? "who is at work there" : undefined),
  });
  return (
    <section ref={box} className={`${cardVariants()} font-sans text-base`} aria-labelledby={`back-${heading}`}>
      <Heading id={`back-${heading}`} tabIndex={-1} className="font-semibold">Take back your yes to <Inert text={name} />?</Heading>
      <p>{ENDS[of]} What you decided about the budget and about the end of its runs is gone too.</p>
      <Wait of={read} what="who is at work there">
        {() => running.length === 0 ? <p>Nothing is at work there now.</p> : (
          <div className="grid gap-1.5">
            <p className="font-semibold">{running.length === 1 ? "One is at work there now, and Orchard ends it:" : `${running.length} are at work there now, and Orchard ends them:`}</p>
            <ul className="list-disc pl-4.5">{running.map((worker) => <li key={oneWorker(worker)}><Who of={worker} /></li>)}</ul>
            <p>What was saved is kept. Anything newer is set aside as unfinished. What was used so far still counts, on your plan or on the bill.</p>
            <p>Only the plugin can stop an agent. If it does not answer, or something in its folder has changed, the agent may work on, and Orchard says so at its task or thread. Nothing it does from then on counts, and nothing takes its place before that is settled.</p>
          </div>
        )}
      </Wait>
      <div className="btns">
        <Act look="stop" change={change} shown={shown} onAct={(was) => void change.send<Plugin | Account, TakeBackYes>(`${path}/take-back`, {
          at: was.at, stops: was.running.map(({ phaseId, generation }) => ({ phaseId, generation })),
        }, { say: `You took back your yes to ${name}`, focus: heading })}>
          Take it back{running.length > 0 && ` and end ${running.length === 1 ? "it" : "them"}`}
        </Act>
        <Button variant="outline" onClick={cancel}>Not now</Button>
      </div>
    </section>
  );
}

/** Accounts belong to no project, so a Lead needs the name of its own. Threads belong to none either. */
function Who({ of }: { of: RunsNow }): ReactNode {
  const projects = useRead(paths.read.projects).value;
  const project = projects?.find(({ id }) => id === of.projectId);
  if (of.threadId !== undefined) return <>The thread <a className="text-primary" href={href(["threads", of.threadId])}><Inert text={of.title ?? "without a name"} /></a></>;
  return of.taskId === undefined ? <>The Lead of {project ? <ProjectName of={project} /> : "a project"}</> : <Worker of={of} />;
}
