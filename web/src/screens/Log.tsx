import { useEffect, useRef, useState } from "react";
import type { Read } from "../api/host.ts";
import type { LogLine, Run } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Inert } from "../text/Text.tsx";
import { Summary, Wait, When } from "../ui/parts.tsx";
import { useHost, useRead } from "../ui/use.ts";
import { count, isOver, logWord } from "../ui/words.ts";

const RECENT = 300;
const PAGE = 500;
const LONG = 3000;

/** Names one run, so that having read its log counts for no other. */
export const logOf = (path: Read<LogLine[]>, run: Run) => `${path} ${run.generation}`;

/** The newest lines first of all, and older ones on request. */
export function Log({ path, run }: { path: Read<LogLine[]>; run: Run | undefined }) {
  const loaded = useRead(path);
  return (
    <Wait of={loaded} what="the log">
      {(lines) => <Lines key={run?.generation} path={path} lines={lines} run={run} whole={!loaded.behind} />}
    </Wait>
  );
}

function Lines({ path, lines, run, whole }: { path: Read<LogLine[]>; lines: LogLine[]; run: Run | undefined; whole: boolean }) {
  const host = useHost();
  // Without one, the newest lines are shown and older ones make room for them.
  const [from, setFrom] = useState<number>();
  const end = useRef<HTMLParagraphElement>(null);
  // What the closed room printed can be far more than the rest, and must not take its place.
  const own = lines.filter((line) => line.kind !== "room");
  const loaded = lines[0]?.n ?? 1;
  const first = from === undefined ? own.at(-RECENT)?.n ?? loaded : Math.max(from, loaded);
  const shown = own.filter((line) => line.n >= first);
  const earlier = own.length - shown.length + loaded - 1;
  const enough = loaded === 1 || shown.length >= RECENT || own.length === lines.length;
  useEffect(() => { if (!enough) void host.older(path); }, [enough, loaded, host, path]);
  const back = () => {
    const next = Math.max(1, first - PAGE);
    setFrom(next);
    if (loaded > next) void host.older(path);
  };
  return (
    <>
      {!lines.length && <p>Nothing logged yet.</p>}
      {lines.length > 0 && (
        <p className="flex flex-wrap gap-x-3 gap-y-2">
          {earlier > 0 && <Button variant="outline" onClick={back}>Show {earlier > PAGE ? `${PAGE} of ` : ""}{count(earlier, "earlier line")}</Button>}
          <Button variant="outline" onClick={() => end.current?.focus()}>Go to the end</Button>
        </p>
      )}
      <Listed lines={shown} />
      <OfRoom lines={lines.filter((line) => line.kind === "room")} whole={loaded === 1} run={run} />
      <p ref={end} tabIndex={-1} className="text-base text-muted-foreground">{run && isOver(run) ? `The log of worker ${run.generation} ends here.` : run?.endedAt ? "It ended, and its last lines can still come." : "More follows while it works."}</p>
      {run && isOver(run) && whole && enough && <Seen key={logOf(path, run)} run={logOf(path, run)} />}
    </>
  );
}

function Listed({ lines }: { lines: LogLine[] }) {
  return (
    <div className="@container w-full font-sans text-base">
      <ol className="grid list-none grid-cols-[auto_minmax(min-content,1fr)] gap-x-3.5 @lg:grid-cols-[auto_auto_minmax(0,1fr)]">{lines.map((line) => <Line key={line.n} line={line} />)}</ol>
    </div>
  );
}

/** What the program in the closed room printed. It only helps to find a fault, so it opens by itself only once the run failed. */
function OfRoom({ lines, whole, run }: { lines: LogLine[]; whole: boolean; run: Run | undefined }) {
  const [all, setAll] = useState(false);
  if (!lines.length) return null;
  const more = all ? 0 : Math.max(0, lines.length - RECENT);
  return (
    <details className="w-full" open={run?.ending === "failed" || run?.ending === "lost"}>
      <Summary>What the program in the closed room printed ({whole ? "" : "the last "}{count(lines.length, "line")})</Summary>
      {more > 0 && <Button variant="outline" onClick={() => setAll(true)}>Show {count(more, "earlier line")} of the room</Button>}
      <Listed lines={lines.slice(more)} />
    </details>
  );
}

/** Stands below the last line. Once it is on screen, the owner has had the end of the log in front of them. */
function Seen({ run }: { run: string }) {
  const host = useHost();
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const look = new IntersectionObserver((all) => { if (all.some((one) => one.isIntersecting)) host.sawEnd(run); });
    look.observe(mark.current!);
    return () => look.disconnect();
  }, [host, run]);
  return <span ref={mark} className="block h-px" />;
}

const LOOKS: Partial<Record<LogLine["kind"], string>> = { problem: "text-destructive", orchard: "text-primary" };

function Line({ line }: { line: LogLine }) {
  const [all, setAll] = useState(false);
  const long = line.text.length > LONG && !all;
  return (
    <li className="col-span-full grid grid-cols-subgrid border-t border-border py-1.75">
      <span className="text-muted-foreground [&_time]:whitespace-normal"><When at={line.at} /></span>
      <b className={`font-semibold ${LOOKS[line.kind] ?? "text-muted-foreground"}`}>{logWord[line.kind]}</b>
      <span data-slot="what" className={`col-span-full w-0 min-w-full @lg:col-span-1 ${line.kind === "ran" || line.kind === "edited" ? "font-mono text-sm" : ""}`}>
        <Inert text={long ? line.text.slice(0, LONG) : line.text} />
        {long && <button type="button" className="link" onClick={() => setAll(true)}>Show the rest</button>}
      </span>
    </li>
  );
}
