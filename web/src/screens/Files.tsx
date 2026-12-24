import { useState } from "react";
import type { Changes, FileKind } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Inert } from "../text/Text.tsx";
import { Summary } from "../ui/parts.tsx";
import { count } from "../ui/words.ts";

const BECOMES: Record<FileKind, string> = {
  program: "can be run now",
  ordinary: "cannot be run any more",
  link: "is a link now",
};

/** `closed` shows the names only, until one opens a file. */
export function Files({ changes: { files, more, moreBecome }, closed = false }: { changes: Changes; closed?: boolean }) {
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-2 font-sans text-base">
      <p className="text-muted-foreground">{count(files.length + more, "file")} changed</p>
      {files.map((file) => (
        <details key={file.path} open={!closed && files.length <= 4} className="overflow-clip rounded-md border border-border">
          <Summary className="rounded-none px-3 py-1.5 hover:bg-hover hover:no-underline focus-visible:-outline-offset-2">
            <Inert text={file.path} />
            <span className="ml-2.5 text-sm font-normal"><span className="text-done">{file.added} added</span>, <span className="text-destructive">{file.removed} removed</span>{file.becomes && <>, <b className="text-foreground">{BECOMES[file.becomes]}</b></>}</span>
          </Summary>
          {file.patch === undefined
            ? <p className="px-3 pb-2.5 text-muted-foreground">Too large to show here, or not text.</p>
            : <Patch text={file.patch} />}
        </details>
      ))}
      {more > 0 && <p className="note">{count(more, "more file")} changed and {more === 1 ? "is" : "are"} not listed here. Your repository has all of them.{moreBecome !== undefined && ` ${moreBecome} of them can be run from now on, or not any more, or became a link.`}</p>}
    </div>
  );
}

const MOST = 600;

function Patch({ text }: { text: string }) {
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
