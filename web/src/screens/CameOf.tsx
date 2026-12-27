import type { AskedOutside, Kind } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { outcomeSaid, requestFacts } from "../ui/asked.ts";
import { More, When } from "../ui/parts.tsx";
import { count } from "../ui/words.ts";
import { Wrong } from "./Wrong.tsx";
import { versionSaid } from "../ui/kinds.ts";

type Of = { request: AskedOutside; kind: Kind | undefined; open: (url: string) => void };

/** Concise event status for an outside bot/job request, with retry history in a disclosure. */
export function CameOf({ request, kind, version, open }: Of & { version: string }) {
  const { state, nextAt, happenedTo, link, part, tries } = request;
  const facts = requestFacts(request, kind);
  const waits = state === "asked" || state === "running";
  return (
    <div className="grid justify-items-start gap-0.5 text-sm text-muted-foreground">
      {waits && part !== undefined && <p>Waiting for <Inert text={part} /></p>}
      {facts.length > 0 && <p><Inert text={facts.join(" ")} /></p>}
      {nextAt !== undefined && <p className="text-foreground">Next retry <When at={nextAt} /></p>}
      {happenedTo !== undefined && <p>Asked on <code>{versionSaid(version)}</code>, applied to <code>{versionSaid(happenedTo)}</code>.</p>}
      {link !== undefined && tries.length < 2 && <button type="button" className="link min-h-6 touch:min-h-touch" onClick={() => open(link)}>View run</button>}
      {tries.length > 1 && <More title={<span className="text-sm font-normal">{count(tries.length, "attempt")}</span>}>{() => <Tries request={request} kind={kind} open={open} />}</More>}
    </div>
  );
}

/** Each attempt with how it ended and where to view it. */
export function Tries({ request: { tries, part }, kind, open }: Of) {
  return (
    <ol className="grid w-full list-none gap-1 text-sm" aria-label="Attempts">
      {tries.map(({ actionId, at, state, outcome, link }, i) => (
        <li key={actionId} className="flex flex-wrap items-baseline gap-x-2">
          <span>{i + 1}. <When at={at} /></span>
          <span>{state === "failed" ? <Wrong><Inert text={outcomeSaid(outcome, kind)} /></Wrong> : { sending: "sending", asked: "waiting", running: "running", happened: "succeeded", no_answer: "no answer" }[state]}</span>
          {link !== undefined && <button type="button" className="link min-h-6 touch:min-h-touch" onClick={() => open(link)}>View<span className="sr-only">: attempt {i + 1}{part !== undefined && <> of <Inert text={part} /></>}</span></button>}
        </li>
      ))}
    </ol>
  );
}
