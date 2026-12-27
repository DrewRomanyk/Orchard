import { Component, memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import type { Evidence, EvidenceFile } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogContent, DialogTitle } from "../components/dialog.tsx";
import { ArrowLeft, ArrowRight, Larger } from "../components/icons.tsx";
import { plain } from "../text/inert.ts";
import { Doc, Inert } from "../text/Text.tsx";
import { Facts } from "../ui/parts.tsx";
import { rowsOf } from "../ui/table.ts";
import { useFile, type File } from "../ui/use.ts";
import { count } from "../ui/words.ts";
import { CLOSED_FRAME } from "./Panel.tsx";
import { ProofChart } from "./ProofChart.tsx";

/** Something to look at. What a worker only says stands with the output of the checks. */
type Shows = Evidence & { file: EvidenceFile };
export const showsOf = (evidence: Evidence[]): Shows[] => evidence.filter((one): one is Shows => one.file !== undefined);

/** Below this many stands a button for the rest. */
const FIRST = 4;
/** More rows than this take a browser long, and nobody reads them. */
const ROWS = 500;
/** The same for a text. */
const SIGNS = 100_000;

/**
 * What a worker shows of its result. It is the worker's word and never a check, so it stands under a line that says
 * whose it is. All of it comes from an agent: a page only ever runs in a closed frame, and anything else only as a
 * picture, a video or text.
 */
export function Proof({ evidence }: { evidence: Evidence[] }) {
  const id = useId();
  const all = showsOf(evidence);
  const [more, setMore] = useState(false);
  const [large, setLarge] = useState<{ n: number; run: boolean }>();
  if (!all.length) return null;
  const shown = more ? all : all.slice(0, FIRST);
  return (
    <section aria-labelledby={id} className="@container grid grid-cols-[minmax(0,1fr)] gap-2">
      <h3 id={id} className="font-semibold">What the worker shows</h3>
      <ul className={cn("grid list-none grid-cols-[minmax(0,1fr)] gap-3", all.length > 1 && "@xl:grid-cols-2", all.length === 2 && "@xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]")}>
        {shown.map((one, n) => <Card key={one.file.id} one={one} onLarge={(run = false) => setLarge({ n, run })} />)}
      </ul>
      {all.length > shown.length && <Button variant="outline" className="justify-self-start" onClick={() => setMore(true)}>Show {all.length - shown.length} more</Button>}
      {large && all[large.n] && <Large all={all} one={all[large.n]!} n={large.n} run={large.run} onMove={(n) => setLarge({ n, run: false })} onClose={() => setLarge(undefined)} />}
    </section>
  );
}

/** Its height never depends on what the file turns out to be, so nothing below moves when it arrives. */
function Card({ one, onLarge }: { one: Shows; onLarge: (run?: boolean) => void }) {
  const id = useId();
  const { file, claim } = one;
  const open = { "aria-label": "See it large:", "aria-labelledby": `${id}-open ${id}`, id: `${id}-open` };
  return (
    <li className="flex flex-col overflow-clip rounded-lg border border-border">
      <div className="relative h-58 bg-muted">
        {file.sort === "page" ? (
          <BeforeOpening about={id} onOpen={() => onLarge(true)} />
        ) : file.sort === "picture" ? (
          <button type="button" {...open} className="block size-full cursor-zoom-in -outline-offset-2" onClick={() => onLarge()}>
            {one.before ? <Compare now={file} before={one.before} cover /> : <Shown file={file} alt="" className="size-full object-cover object-left-top" />}
          </button>
        ) : <Holds key={file.id}><Inside one={one} /></Holds>}
      </div>
      <div className="flex min-h-11 flex-1 items-center gap-2 border-t border-border py-1 pr-1.5 pl-3 text-sm">
        <p id={id} className="line-clamp-2 min-w-0 flex-1" title={plain(claim)}><Inert text={claim} /></p>
        {file.sort !== "page" && file.sort !== "picture" && <Button {...open} variant="ghost" size="icon" onClick={() => onLarge()}><Larger /></Button>}
      </div>
    </li>
  );
}

/** What cannot be drawn takes only its own place, never the decision beside it. */
class Holds extends Component<{ children: ReactNode }> {
  override state = { fell: false };
  static getDerivedStateFromError() { return { fell: true }; }
  override render() {
    return this.state.fell ? <p className="grid size-full place-content-center p-3 text-center text-muted-foreground">Orchard cannot show this.</p> : this.props.children;
  }
}

/** What is not a picture, in a card or `large`. A file can be so large that the page stands still while it is read, so that happens once. */
const Inside = memo(function Inside({ one, large = false }: { one: Shows; large?: boolean }) {
  const { file, chart } = one;
  const got = useFile(file.id);
  const { url, text } = got;
  const rows = useMemo(() => (file.sort === "table" && text !== undefined ? rowsOf(text) : undefined), [file.sort, text]);
  if (file.sort === "video") {
    return url === undefined ? <Waits got={got} /> : <video src={url} controls playsInline preload="metadata" className="size-full bg-black object-contain" />;
  }
  if (text === undefined) return <Waits got={got} />;
  const box = cn("size-full bg-background px-3.5 py-3", large ? "overflow-auto" : "overflow-hidden");
  if (file.sort === "table") {
    if (rows && chart && !large) return <ProofChart rows={rows} chart={chart} className={box} />;
    return (
      <div className={cn(box, large && "grid content-start gap-4")}>
        {rows && chart && <ProofChart rows={rows} chart={chart} className="h-[min(26rem,55dvh)]" />}
        {rows ? <Table rows={rows} most={large ? ROWS : 8} /> : <Raw text={text} />}
      </div>
    );
  }
  return <div className={box}>{file.sort === "data" ? <Data text={text} most={large ? 50 : 4} /> : <Doc text={text.slice(0, large ? SIGNS : 2000)} top={large ? 3 : 4} />}</div>;
});

/** It keeps its place while the file is on its way, and says if it does not come. */
function Waits({ got }: { got: File }) {
  return (
    <div className="grid size-full place-content-center justify-items-center gap-2 p-3 text-center text-muted-foreground" aria-busy={!got.failed}>
      {got.failed ? <><p>This could not be loaded.</p><Button variant="outline" size="sm" onClick={got.again}>Try again</Button></> : <span className="sr-only">Loading</span>}
    </div>
  );
}

function Shown({ file, alt, className }: { file: EvidenceFile; alt: string; className: string }) {
  const got = useFile(file.id);
  const [broken, breaks] = useState(false);
  if (broken) return <div className="grid size-full place-content-center text-muted-foreground"><p>Your browser cannot show this picture.</p></div>;
  if (got.url === undefined) return got.failed && alt === "" ? <span className="grid size-full place-content-center text-muted-foreground">This could not be loaded.</span> : <Waits got={got} />;
  return <img src={got.url} alt={alt} width={file.width} height={file.height} className={className} onError={() => breaks(true)} />;
}

const TAG = "absolute bottom-2 rounded-sm border border-border bg-popover px-1.5 text-xs font-semibold text-foreground";

/** The same place in both, one over the other. Everything left of the line is how it was. `cover` is for a card, where nothing can be moved. */
function Compare({ now, before, cover = false, alt = "" }: { now: EvidenceFile; before: EvidenceFile; cover?: boolean; alt?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, move] = useState(50);
  // The policy of the page allows no style in the markup.
  useLayoutEffect(() => box.current!.style.setProperty("--at", `${at}%`), [at]);
  const look = cover ? "size-full object-cover object-left-top" : "max-h-[calc(100dvh-13rem)] w-auto max-w-full object-contain";
  return (
    <div ref={box} className={cn("relative has-focus-visible:outline-2 has-focus-visible:outline-ring", cover ? "size-full" : "w-fit max-w-full")}>
      <Shown file={now} alt={alt} className={cn("block", look)} />
      <div className="absolute inset-0 [clip-path:inset(0_calc(100%-var(--at))_0_0)] bg-muted">
        <Shown file={before} alt="" className={cn("size-full object-left-top", cover ? "object-cover" : "object-contain")} />
      </div>
      <div className="pointer-events-none absolute inset-y-0 left-(--at) w-0.5 -translate-x-1/2 bg-primary" />
      <span className={cn(TAG, "left-2", at < 12 && "invisible")}>Before</span><span className={cn(TAG, "right-2", at > 88 && "invisible")}>Now</span>
      {!cover && <input type="range" min="0" max="100" value={at} onChange={(event) => move(Number(event.target.value))} aria-label="How much of the picture from before to see"
        className="absolute inset-0 size-full cursor-ew-resize touch-pan-y opacity-0" />}
    </div>
  );
}

function Table({ rows: [head, ...rows], most }: { rows: string[][]; most: number }) {
  return (
    <>
      <table className="w-full border-collapse text-sm">
        <thead><tr>{head!.map((name, i) => <th key={i} scope="col" className="border-b border-input px-2 py-1 text-left font-semibold whitespace-nowrap"><Inert text={name} /></th>)}</tr></thead>
        <tbody>{rows.slice(0, most).map((row, n) => <tr key={n}>{row.map((cell, i) => <td key={i} className="border-b border-border px-2 py-1"><Inert text={cell} /></td>)}</tr>)}</tbody>
      </table>
      {rows.length > most && <p className="pt-2 text-sm text-muted-foreground">And {count(rows.length - most, "more row", "more rows")}.</p>}
    </>
  );
}

const Raw = ({ text }: { text: string }) => <pre className="text-sm wrap-anywhere whitespace-pre-wrap"><Inert text={text.slice(0, SIGNS)} />{text.length > SIGNS && "\n…"}</pre>;

const isThing = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const says = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

/** One card for each thing in a list. What has no such form stands there as it is. */
function Data({ text, most }: { text: string; most: number }) {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return <Raw text={text} />; }
  const things = Array.isArray(value) && value.length > 0 && value.every(isThing) ? value : isThing(value) ? [value] : undefined;
  // As it is in the file: with a new line for each step inwards, a small file could become a hundred times as large.
  if (!things) return <Raw text={text} />;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
      {things.slice(0, most).map((thing, n) => (
        <div key={n} className={cn(things.length > 1 && "rounded-md border border-border px-3 py-2")}>
          <Facts rows={Object.entries(thing).slice(0, 40).map(([name, one]) => [name, <Inert text={says(one).slice(0, 2000)} />])} />
        </div>
      ))}
      {things.length > most && <p className="text-sm text-muted-foreground">And {things.length - most} more.</p>}
    </div>
  );
}

/** What has arrows of its own, or takes them away. */
const OWN_ARROWS = "input, video, iframe, [data-own-arrows]";

/** One at a time over the page, with the arrow keys from one to the next. */
function Large({ all, one, n, run, onMove, onClose }: { all: Shows[]; one: Shows; n: number; run: boolean; onMove: (n: number) => void; onClose: () => void }) {
  const [raw, setRaw] = useState<number>();
  const [ran, runs] = useState(run ? one.file.id : undefined);
  const { file, before, claim, method, observed, point } = one;
  // On the whole page, because this is on the screen a moment before it has the focus, and a key counts from then on.
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (!step || !all[n + step] || (event.target as Element).closest(OWN_ARROWS)) return;
      event.preventDefault();
      onMove(n + step);
    };
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  });
  const title = useRef<HTMLHeadingElement>(null);
  const hasRaw = file.sort === "table" || file.sort === "data" || file.sort === "text";
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent initialFocus={title} className="h-[calc(100dvh-2rem)] max-w-[min(100%-2rem,82rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-3">
        <DialogTitle ref={title} tabIndex={-1} className="pr-10 outline-none"><Inert text={claim} /></DialogTitle>
        <div key={file.id} className="grid min-h-0 grid-cols-[minmax(0,1fr)] overflow-auto rounded-md border border-border bg-muted">
          {file.sort === "picture" ? (
            <div className="grid min-h-0 place-content-center">
              {before ? <Compare now={file} before={before} alt={plain(claim)} /> : <Shown file={file} alt={plain(claim)} className="max-h-[calc(100dvh-13rem)] w-auto max-w-full object-contain" />}
            </div>
          ) : file.sort === "page" ? (ran === file.id
            ? <PageFrame address={file.address} name={plain(claim)} />
            : <BeforeOpening onOpen={() => runs(file.id)} />
          ) : raw === file.id ? <RawOf file={file} /> : <Holds key={file.id}><Inside one={one} large /></Holds>}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="grid max-h-28 min-w-0 flex-1 basis-60 gap-0.5 overflow-auto text-sm">
            {observed && <p><Inert text={observed} /></p>}
            {method && <p className="text-muted-foreground"><Inert text={method} /></p>}
            {point && <p className="text-muted-foreground">For: <Inert text={point} /></p>}
          </div>
          {hasRaw && <Button variant="outline" aria-pressed={raw === file.id} onClick={() => setRaw(raw === file.id ? undefined : file.id)}>As it is in the file</Button>}
          {all.length > 1 && (
            <div className="flex items-center gap-1.5">
              <Button variant="outline" size="icon" aria-label="The one before" disabled={n === 0} focusableWhenDisabled onClick={() => onMove(n - 1)}><ArrowLeft /></Button>
              <span role="status" className="min-w-12 text-center text-sm">{n + 1} of {all.length}</span>
              <Button variant="outline" size="icon" aria-label="The next one" disabled={n === all.length - 1} focusableWhenDisabled onClick={() => onMove(n + 1)}><ArrowRight /></Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** What the frame cannot stop there stands in `contracts/artifact/README.md`. The worker itself can have no network. */
const BeforeOpening = ({ about, onOpen }: { about?: string; onOpen: () => void }) => (
  <div className="grid size-full place-content-center justify-items-center gap-2 p-3 text-center">
    <Button variant="outline" aria-describedby={about} onClick={onOpen}>Open the page</Button>
    <p className="max-w-80 text-sm text-muted-foreground">An agent wrote it. In Safari a page that is made for it could pass on what it holds.</p>
  </div>
);

function RawOf({ file }: { file: EvidenceFile }) {
  const got = useFile(file.id);
  return got.text === undefined ? <Waits got={got} /> : <div className="overflow-auto bg-background p-3.5"><Raw text={got.text} /></div>;
}

/**
 * A page that an agent wrote, in the closed frame of a panel. Only a tap of the owner opens it, because in Safari one that
 * never ends takes Orchard's page with it. While it is here nothing else can be typed into, so it has no keyboard to take.
 */
function PageFrame({ address, name }: { address: string | undefined; name: string }) {
  // Another address for the same file is no reason to begin again.
  const [src] = useState(address);
  return <iframe {...CLOSED_FRAME} src={src} title={name} className="block size-full border-0 bg-white" />;
}
