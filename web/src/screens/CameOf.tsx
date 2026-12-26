import type { AskedOutside, Kind } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { outcomeSaid, requestFacts } from "../ui/asked.ts";
import { More, When } from "../ui/parts.tsx";
import { count } from "../ui/words.ts";
import { versionSaid } from "../ui/kinds.ts";

type Of = { request: AskedOutside; kind: Kind | undefined; open: (url: string) => void };

/** What is known of a request beyond its one word, and when Orchard goes on by itself. */
export function CameOf({ request, kind, version, open }: Of & { version: string }) {
  const { state, until, nextAt, happenedTo, link, part, tries } = request;
  const facts = requestFacts(request, kind);
  const waits = state === "asked" || state === "running";
  return (
    <div className="grid justify-items-start gap-0.5 text-sm text-muted-foreground">
      {facts.length > 0 && <p><Inert text={facts.join(" ")} /></p>}
      {waits && until !== undefined && <p>{part !== undefined && <>“<Inert text={part} />” tells how it went. </>}If nothing comes of it by <When at={until} />, it stands under “Needs you”.</p>}
      {nextAt !== undefined && <p className="text-foreground">Orchard asks again <When at={nextAt} />, if everything else is right then.</p>}
      {happenedTo !== undefined && <p>Its content changed after that: it was asked for <code>{versionSaid(version)}</code>, and it happened to <code>{versionSaid(happenedTo)}</code>.</p>}
      {link !== undefined && tries.length < 2 && <button type="button" className="link min-h-6 touch:min-h-touch" onClick={() => open(link)}>Look at how it went</button>}
      {tries.length > 1 && <More title={<span className="text-sm font-normal">{count(tries.length, "try", "tries")}</span>}>{() => <Tries request={request} kind={kind} open={open} />}</More>}
    </div>
  );
}

/** Each one with how it ended and where to read more. */
export function Tries({ request: { tries, part }, kind, open }: Of) {
  return (
    <ol className="grid w-full list-none gap-1 text-sm" aria-label="Each try">
      {tries.map(({ actionId, at, state, outcome, link }, i) => (
        <li key={actionId} className="flex flex-wrap items-baseline gap-x-2">
          <span>{i + 1}. <When at={at} /></span>
          <span><Inert text={state === "failed" ? outcomeSaid(outcome, kind) : { sending: "on its way", asked: "no answer yet", running: "at work", happened: "happened", no_answer: "no answer" }[state]} /></span>
          {link !== undefined && <button type="button" className="link min-h-6 touch:min-h-touch" onClick={() => open(link)}>Look at it<span className="sr-only">: try {i + 1}{part !== undefined && <> of <Inert text={part} /></>}</span></button>}
        </li>
      ))}
    </ol>
  );
}
