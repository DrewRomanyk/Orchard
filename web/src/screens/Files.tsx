import { useState } from "react";
import type { Changes, LogLine } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { When } from "../ui/parts.tsx";
import { count, logWord } from "../ui/words.ts";

export function Files({ changes: { files, more } }: { changes: Changes }) {
  return (
    <div className="files">
      <p className="quiet">{count(files.length + more, "file")} changed</p>
      {files.map((file) => (
        <details key={file.path} open={files.length <= 4}>
          <summary>
            <Inert text={file.path} />
            <span className="sum"><span className="plus">{file.added} added</span>, <span className="minus">{file.removed} removed</span></span>
          </summary>
          {file.patch === undefined
            ? <p className="quiet more">Too large to show here, or not text.</p>
            : <Patch text={file.patch} />}
        </details>
      ))}
      {more > 0 && <p className="note">{count(more, "more file")} changed and {more === 1 ? "is" : "are"} not listed here. Your repository has all of them.</p>}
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
      <div className="patch">
        {shown.map((line, i) => {
          if (line.startsWith("@@")) return <div key={i} className="hunk"><Inert text={line} /></div>;
          if (line.startsWith("+")) return <ins key={i}><span className="unseen">Added: </span><Inert text={line} /></ins>;
          if (line.startsWith("-")) return <del key={i}><span className="unseen">Removed: </span><Inert text={line} /></del>;
          return <div key={i}><Inert text={line || " "} /></div>;
        })}
      </div>
      {shown.length < body.length && (
        <button type="button" className="btn plain" onClick={() => setAll(true)}>Show {count(body.length - shown.length, "more line")}</button>
      )}
    </>
  );
}

const RECENT = 300;
const LONG = 3000;

export function LogLines({ lines }: { lines: LogLine[] }) {
  const [all, setAll] = useState(false);
  if (!lines.length) return <p>Nothing logged yet.</p>;
  const shown = all ? lines : lines.slice(-RECENT);
  return (
    <>
      {shown.length < lines.length && (
        <button type="button" className="btn plain" onClick={() => setAll(true)}>
          Show {count(lines.length - shown.length, "earlier line")}
        </button>
      )}
      <ol className="log">{shown.map((line) => <Line key={line.n} line={line} />)}</ol>
    </>
  );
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
