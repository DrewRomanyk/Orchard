import { useEffect, useRef, useState } from "react";
import type { Read } from "../api/host.ts";
import type { LogLine, Run } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Wait, When } from "../ui/parts.tsx";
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
      {(lines) => <Lines path={path} lines={lines} run={run} whole={!loaded.behind} />}
    </Wait>
  );
}

function Lines({ path, lines, run, whole }: { path: Read<LogLine[]>; lines: LogLine[]; run: Run | undefined; whole: boolean }) {
  const host = useHost();
  // Without one, the newest lines are shown and older ones make room for them.
  const [from, setFrom] = useState<number>();
  const end = useRef<HTMLParagraphElement>(null);
  const shown = from === undefined ? lines.slice(-RECENT) : lines.filter((line) => line.n >= from);
  const first = shown[0]?.n ?? 1;
  const back = () => {
    const next = Math.max(1, first - PAGE);
    setFrom(next);
    if ((lines[0]?.n ?? 1) > next) void host.older(path);
  };
  return (
    <>
      {!lines.length && <p>Nothing logged yet.</p>}
      {shown.length > 0 && (
        <p className="links">
          {first > 1 && <button type="button" className="btn plain" onClick={back}>Show {first - 1 > PAGE ? `${PAGE} of ` : ""}{count(first - 1, "earlier line")}</button>}
          <button type="button" className="link" onClick={() => end.current?.focus()}>Go to the end</button>
        </p>
      )}
      <ol className="log">{shown.map((line) => <Line key={line.n} line={line} />)}</ol>
      <p ref={end} tabIndex={-1} className="quiet">{run && isOver(run) ? `The log of worker ${run.generation} ends here.` : "More follows while it works."}</p>
      {run && isOver(run) && whole && <Seen key={logOf(path, run)} run={logOf(path, run)} />}
    </>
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
  return <span ref={mark} className="end" />;
}

function Line({ line }: { line: LogLine }) {
  const [all, setAll] = useState(false);
  const long = line.text.length > LONG && !all;
  return (
    <li className={line.kind}>
      <span className="when"><When at={line.at} /></span>
      <b>{logWord[line.kind]}</b>
      <span className="what">
        <Inert text={long ? line.text.slice(0, LONG) : line.text} />
        {long && <button type="button" className="link" onClick={() => setAll(true)}>Show the rest</button>}
      </span>
    </li>
  );
}
