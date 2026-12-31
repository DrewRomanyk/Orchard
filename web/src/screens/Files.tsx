import { memo, useMemo, useState, type ReactNode } from "react";
import { cn } from "cn";
import type { ChangedName, Changes, FileChange, FileKind } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { useColors, type Parts } from "../text/colors.ts";
import { ChangedLine, Inert } from "../text/Text.tsx";
import { FileLink, type Comparison } from "../ui/comparison.tsx";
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
  return <Totals files={all.length} added={sum("added")} removed={sum("removed")} />;
}

export function Totals({ files, added, removed }: { files: number; added: number; removed: number }) {
  return <>{count(files, "file")} <span className="text-done"><span aria-hidden="true">+{added}</span><span className="sr-only">, {added} added</span></span> <span className="text-destructive"><span aria-hidden="true">−{removed}</span><span className="sr-only">, {removed} removed</span></span></>;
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
export function Files({ changes, at, closed = false, reviewed = false, marks }: { changes: Changes; at?: Comparison | undefined; closed?: boolean; reviewed?: boolean; marks?: Map<string, Marks> }) {
  const { files, more } = changes;
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-2 font-sans text-base">
      <p className="text-sm text-muted-foreground"><Size of={{ files, more }} /></p>
      {files.map((file, i) => (
        <details key={marks ? file.path : i} open={!closed && files.length <= 4 || marks?.has(file.path) === true} className="overflow-clip rounded-md border border-border">
          <Summary className="rounded-none px-3 py-1.5 hover:bg-hover hover:no-underline focus-visible:-outline-offset-2">
            <FileLink path={file.path} at={at} changes={changes} />
            <Much of={file} binary={isBinary(file)} />
          </Summary>
          {marks?.get(file.path)?.top}
          {isBinary(file)
            ? <p className="px-3 pb-2.5">Git takes this file for binary, so its content is not shown here.{reviewed && " The reviewer’s git does show it."}</p>
            : file.patch === undefined
            ? <p className="px-3 pb-2.5 text-muted-foreground">Too large to show here.</p>
            : marks ? <MarkedPatch text={file.patch} path={file.path} marks={marks.get(file.path)?.lines} /> : <Patch text={file.patch} path={file.path} />}
        </details>
      ))}
      {more.length > 0 && <More changes={changes} at={at} />}
    </div>
  );
}

function Much({ of, binary = false }: { of: ChangedName; binary?: boolean }) {
  return <span className="ml-2.5 text-sm font-normal">{binary ? "binary" : <><span className="text-done">{of.added} added</span>, <span className="text-destructive">{of.removed} removed</span></>}{of.becomes && <>, <b className="text-foreground">{BECOMES[of.becomes]}</b></>}</span>;
}

/** Of so many files only the names are here. There can be thousands, so they are drawn once one looks. */
function More({ changes, at }: { changes: Changes; at: Comparison | undefined }) {
  const all = changes.more;
  const [open, setOpen] = useState(false);
  const become = all.filter((file) => file.becomes).length;
  return (
    <details className="overflow-clip rounded-md border border-border" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <Summary className="rounded-none px-3 py-1.5 hover:bg-hover hover:no-underline focus-visible:-outline-offset-2">
        {count(all.length, "more file")} changed
        <span className="ml-2.5 text-sm font-normal">names only{become > 0 && <>, <b className="text-foreground">{become} of them can be run from now on, or not any more, or became a link</b></>}</span>
      </Summary>
      {open && <ul className="grid list-none gap-1 px-3 pb-2.5">{all.map((file, i) => <li key={i}><FileLink path={file.path} at={at} changes={changes} /><Much of={file} /></li>)}</ul>}
    </details>
  );
}

const MOST = 600;
/** So many lines are drawn as one, and in a long change only near the screen. */
const TOGETHER = 100;

/** A patch, or only the lines of one. The ending of `path` says which language it has. */
export function Patch({ text, path }: { text: string; path: string }) {
  const [all, setAll] = useState(false);
  const lines = useMemo(() => {
    const lines = text.replace(/\n$/, "").split("\n");
    // File headers repeat the name above. They end where the first hunk starts.
    return lines.slice(Math.max(0, lines.findIndex((line) => line.startsWith("@@"))));
  }, [text]);
  const { box, parts } = useColors(path, useMemo(() => lines.join("\n"), [lines]));
  const shown = all ? lines.length : Math.min(MOST, lines.length);
  return (
    <>
      <div ref={box} className="border-t border-border py-1.5 font-mono text-xs leading-5">
        {Array.from({ length: Math.ceil(shown / TOGETHER) }, (_, i) => (
          <Block key={i} lines={lines} from={i * TOGETHER} parts={parts} colored={Math.max(0, Math.min(parts.length - i * TOGETHER, TOGETHER))} far={shown > MOST} />
        ))}
      </div>
      {shown < lines.length && (
        <Button variant="outline" className="mx-3 mb-3" onClick={() => setAll(true)}>Show {count(lines.length - shown, "more line")}</Button>
      )}
    </>
  );
}

/** Drawn again only when more of its own lines have colors. */
const Block = memo(function Block({ lines, from, parts, far }: { lines: string[]; from: number; parts: readonly Parts[]; colored: number; far: boolean }) {
  return (
    <div className={far ? "[contain-intrinsic-size:auto_125rem] [content-visibility:auto]" : undefined}>
      {lines.slice(from, from + TOGETHER).map((line, i) => {
        if (line.startsWith("@@")) return <div key={i} className="px-3 text-muted-foreground"><Inert text={line} /></div>;
        const its = <ChangedLine text={line} parts={parts[from + i]} />;
        if (line.startsWith("+")) return <ins key={i} className="block bg-done-soft px-3 no-underline">{its}</ins>;
        if (line.startsWith("-")) return <del key={i} className="block bg-destructive-soft px-3 no-underline">{its}</del>;
        return <div key={i} className="px-3">{its}</div>;
      })}
    </div>
  );
}, (was, is) => was.lines === is.lines && was.colored === is.colored && was.far === is.far);

/** The same with a number at each line and its `marks`. However long it is, all that is marked is there at once. */
function MarkedPatch({ text, path, marks }: { text: string; path: string; marks: Marks["lines"] | undefined }) {
  const [all, setAll] = useState(false);
  const lines = useMemo(() => linesOf(text), [text]);
  const signed = useMemo(() => lines.map((line) => "hunk" in line ? line.hunk : (line.kind === "add" ? "+" : line.kind === "del" ? "-" : " ") + line.text), [lines]);
  const { box, parts } = useColors(path, signed.join("\n"));
  const last = lines.findLastIndex((line) => !("hunk" in line) && line.newNum !== undefined && marks?.has(line.newNum) === true);
  const shown = all ? lines : lines.slice(0, Math.max(MOST, last + 10));
  return (
    <>
      <div ref={box} className="border-t border-border py-1.5 font-mono text-xs leading-5">
        {shown.map((line, i) => {
          if ("hunk" in line) return <div key={i} className="px-3 text-muted-foreground"><Inert text={line.hunk} /></div>;
          const mark = line.newNum === undefined ? undefined : marks?.get(line.newNum);
          const Line = line.kind === "add" ? "ins" : line.kind === "del" ? "del" : "div";
          return (
            <div key={i}>
              <Line className={cn("grid grid-cols-[2.25rem_auto_minmax(0,1fr)] items-center gap-x-1.5 pr-2 no-underline", line.kind === "add" && "bg-done-soft", line.kind === "del" && "bg-destructive-soft", mark?.chosen && "outline-2 -outline-offset-2 outline-primary")}>
                <span aria-hidden="true" className="text-right text-muted-foreground select-none">{line.newNum ?? line.oldNum}</span>
                <span className="flex min-w-7 flex-wrap gap-1 empty:min-w-7">{mark?.pins}</span>
                <span><ChangedLine text={signed[i]!} parts={parts[i]} /></span>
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
