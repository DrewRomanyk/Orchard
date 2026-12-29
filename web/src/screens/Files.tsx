import { useState, type ReactNode } from "react";
import { cn } from "cn";
import type { ChangedName, Changes, FileChange, FileKind } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Inert, OneName } from "../text/Text.tsx";
import { Summary } from "../ui/parts.tsx";
import { count } from "../ui/words.ts";
import { linesOf } from "./pullRequestView.ts";

const BECOMES: Record<FileKind, string> = {
  program: "can be run now",
  ordinary: "cannot be run any more",
  link: "is a link now",
};

/** Git counts no lines of what it takes for binary, which an author can bring about with one byte. One that is too long has its number. */
const isBinary = ({ patch, added, removed }: FileChange) => patch === undefined && added === 0 && removed === 0;

/** How much changed, in one line. */
export function Size({ of: { files, more } }: { of: Pick<Changes, "files" | "more"> }) {
  const all = [...files, ...more];
  const sum = (of: "added" | "removed") => all.reduce((n, file) => n + file[of], 0);
  return <>{count(all.length, "file")} <span className="text-done"><span aria-hidden="true">+{sum("added")}</span><span className="sr-only">, {sum("added")} added</span></span> <span className="text-destructive"><span aria-hidden="true">−{sum("removed")}</span><span className="sr-only">, {sum("removed")} removed</span></span></>;
}

/** What stands at the lines of a file, by the number that a line has now. */
export interface Marks {
  lines: Map<number, { pins: ReactNode; under?: ReactNode; chosen: boolean }>;
  /** About the file as a whole. */
  top?: ReactNode;
}

/**
 * `closed` shows the names only, until one opens a file. `reviewed` says that somebody else wrote it, and an agent reads it for the owner.
 * With `marks` each line has its number, and a file that has one is open.
 */
export function Files({ changes: { files, more }, closed = false, reviewed = false, marks }: { changes: Pick<Changes, "files" | "more">; closed?: boolean; reviewed?: boolean; marks?: Map<string, Marks> }) {
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-2 font-sans text-base">
      <p className="text-sm text-muted-foreground"><Size of={{ files, more }} /></p>
      {files.map((file) => (
        <details key={file.path} open={!closed && files.length <= 4 || marks?.has(file.path) === true} className="overflow-clip rounded-md border border-border">
          <Summary className="rounded-none px-3 py-1.5 hover:bg-hover hover:no-underline focus-visible:-outline-offset-2">
            <OneName text={file.path} />
            <Much of={file} binary={isBinary(file)} />
          </Summary>
          {marks?.get(file.path)?.top}
          {isBinary(file)
            ? <p className="px-3 pb-2.5">Git takes this file for binary, so its content is not shown here.{reviewed && " The reviewer’s git does show it."}</p>
            : file.patch === undefined
            ? <p className="px-3 pb-2.5 text-muted-foreground">Too large to show here.</p>
            : marks ? <MarkedPatch text={file.patch} marks={marks.get(file.path)?.lines} /> : <Patch text={file.patch} />}
        </details>
      ))}
      {more.length > 0 && <More all={more} />}
    </div>
  );
}

function Much({ of, binary = false }: { of: ChangedName; binary?: boolean }) {
  return <span className="ml-2.5 text-sm font-normal">{binary ? "binary" : <><span className="text-done">{of.added} added</span>, <span className="text-destructive">{of.removed} removed</span></>}{of.becomes && <>, <b className="text-foreground">{BECOMES[of.becomes]}</b></>}</span>;
}

/** Of so many files only the names are here. There can be thousands, so they are drawn once one looks. */
function More({ all }: { all: ChangedName[] }) {
  const [open, setOpen] = useState(false);
  const become = all.filter((file) => file.becomes).length;
  return (
    <details className="overflow-clip rounded-md border border-border" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <Summary className="rounded-none px-3 py-1.5 hover:bg-hover hover:no-underline focus-visible:-outline-offset-2">
        {count(all.length, "more file")} changed
        <span className="ml-2.5 text-sm font-normal">names only{become > 0 && <>, <b className="text-foreground">{become} of them can be run from now on, or not any more, or became a link</b></>}</span>
      </Summary>
      {open && <ul className="grid list-none gap-1 px-3 pb-2.5">{all.map((file) => <li key={file.path}><OneName text={file.path} /><Much of={file} /></li>)}</ul>}
    </details>
  );
}

const MOST = 600;

export function Patch({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const lines = text.replace(/\n$/, "").split("\n");
  // File headers repeat the name above. They end where the first hunk starts.
  const from = Math.max(0, lines.findIndex((line) => line.startsWith("@@")));
  const body = lines.slice(from);
  const shown = all ? body : body.slice(0, MOST);
  return (
    <>
      <div className="border-t border-border py-1.5 font-mono text-xs leading-5">
        {shown.map((line, i) => {
          if (line.startsWith("@@")) return <div key={i} className="px-3 text-muted-foreground"><Inert text={line} /></div>;
          if (line.startsWith("+")) return <ins key={i} className="block bg-done-soft px-3 no-underline"><span className="unseen">Added: </span><Inert text={line} /></ins>;
          if (line.startsWith("-")) return <del key={i} className="block bg-destructive-soft px-3 no-underline"><span className="unseen">Removed: </span><Inert text={line} /></del>;
          return <div key={i} className="px-3"><Inert text={line || " "} /></div>;
        })}
      </div>
      {shown.length < body.length && (
        <Button variant="outline" className="mx-3 mb-3" onClick={() => setAll(true)}>Show {count(body.length - shown.length, "more line")}</Button>
      )}
    </>
  );
}

/** The same with a number at each line and its `marks`. However long it is, all that is marked is there at once. */
function MarkedPatch({ text, marks }: { text: string; marks: Marks["lines"] | undefined }) {
  const [all, setAll] = useState(false);
  const lines = linesOf(text);
  const last = lines.findLastIndex((line) => !("hunk" in line) && line.newNum !== undefined && marks?.has(line.newNum) === true);
  const shown = all ? lines : lines.slice(0, Math.max(MOST, last + 10));
  return (
    <>
      <div className="border-t border-border py-1.5 font-mono text-xs leading-5">
        {shown.map((line, i) => {
          if ("hunk" in line) return <div key={i} className="px-3 text-muted-foreground"><Inert text={line.hunk} /></div>;
          const mark = line.newNum === undefined ? undefined : marks?.get(line.newNum);
          const Line = line.kind === "add" ? "ins" : line.kind === "del" ? "del" : "div";
          return (
            <div key={i}>
              <Line className={cn("grid grid-cols-[2.25rem_auto_minmax(0,1fr)] items-center gap-x-1.5 pr-2 no-underline", line.kind === "add" && "bg-done-soft", line.kind === "del" && "bg-destructive-soft", mark?.chosen && "outline-2 -outline-offset-2 outline-primary")}>
                <span aria-hidden="true" className="text-right text-muted-foreground select-none">{line.newNum ?? line.oldNum}</span>
                <span className="flex min-w-7 flex-wrap gap-1 empty:min-w-7">{mark?.pins}</span>
                <span>{line.kind !== "ctx" && <span className="unseen">{line.kind === "add" ? "Added: " : "Removed: "}</span>}<Inert text={`${line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}${line.text}`} /></span>
              </Line>
              {mark?.under && <div className="grid grid-cols-[minmax(0,1fr)] gap-2 border-y border-border bg-muted p-2 font-sans text-base sm:p-3">{mark.under}</div>}
            </div>
          );
        })}
      </div>
      {shown.length < lines.length && (
        <Button variant="outline" className="mx-3 mb-3" onClick={() => setAll(true)}>Show {count(lines.length - shown.length, "more line")}</Button>
      )}
    </>
  );
}
