import { createContext, Fragment, memo, useContext, useId, useRef, type ReactNode } from "react";
import { cn } from "cn";
import { Button } from "../components/button.tsx";
import { useCopy } from "../ui/copy.ts";
import { KINDS, type Parts } from "./colors.ts";
import { addresses, blocks, inline, inName, pieces, plain, type Address, type Piece } from "./inert.ts";

function Marks({ text, of = pieces }: { text: string; of?: (text: string) => Piece[] }): ReactNode {
  return of(text).map((p, i) =>
    p.kind === "text" ? p.value : (
      <span key={i} className="mark" title={`Hidden character ${p.name}`}>{p.value}</span>
    ),
  );
}

/** Draws an address that Orchard knows as a chip, and any other one as `raw`. Without it every address stays text. */
export const Addresses = createContext<((props: { of: Address; raw: ReactNode }) => ReactNode) | undefined>(undefined);

function Linked({ text }: { text: string }): ReactNode {
  const Draw = useContext(Addresses);
  if (!Draw) return <Marks text={text} />;
  return addresses(text).map((one, i) => (typeof one === "string" ? <Marks key={i} text={one} /> : <Draw key={i} of={one} raw={<Marks text={one.raw} />} />));
}

/** As `Inert`, and what Orchard knows by its address is a chip in it. */
export const InertLinked = memo(function InertLinked({ text }: { text: string }) {
  return <span className="inert" dir="auto"><Linked text={text} /></span>;
});

const COLORS: Record<(typeof KINDS)[number], string | undefined> = {
  plain: undefined, comment: "text-code-comment", keyword: "text-code-keyword", string: "text-code-string", value: "text-code-value", name: "text-code-name",
};

/** Any text Orchard did not write itself. Line breaks are kept. `parts` gives code its colors, and what they leave out is there without one. */
export const Inert = memo(function Inert({ text, parts = [] }: { text: string; parts?: Parts | undefined }) {
  const colored: ReactNode[] = [];
  let at = 0;
  for (let i = 0; i < parts.length; i += 2) {
    const piece = <Marks text={text.slice(at, (at += parts[i]!))} />;
    const color = COLORS[KINDS[parts[i + 1]!] ?? "plain"];
    colored.push(color ? <span key={i} className={color}>{piece}</span> : <Fragment key={i}>{piece}</Fragment>);
  }
  return <span className="inert" dir="auto">{colored}<Marks text={text.slice(at)} /></span>;
});

/** A line of a change with its sign, which is a word for who does not see it. Who copies the line gets only the sign. */
export function ChangedLine({ text, parts }: { text: string; parts: Parts | undefined }) {
  const word = text.startsWith("+") ? "Added: " : text.startsWith("-") ? "Removed: " : undefined;
  return <>{word && <span className="unseen select-none">{word}</span>}<Inert text={text || " "} parts={parts} /></>;
}

/** Where something is, such as `github.com/tide/timer`. A line ends behind a slash, and within a name only if that is longer than a line. */
export const Where = ({ text }: { text: string }) => (
  <span className="inert wrap-break-word" dir="auto">{text.split(/(?<=\/)/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}<Marks text={part} /></Fragment>)}</span>
);

/** The name of a file or of anything else that a stranger may have named. It is never more than one line of text. */
export const OneName = ({ text }: { text: string }) => <span className="inert" dir="auto"><Marks text={text} of={inName} /></span>;

/** A name on one line, cut off at its end in the direction it is read. */
export function OneLine({ text, className }: { text: string; className?: string }) {
  return <span title={plain(text)} className={cn("min-w-0 [&_.inert]:block [&_.inert]:truncate [&_.inert]:text-left", className)}><Inert text={text} /></span>;
}

/** The Lead's face. While it `asks` the owner for a decision its eyes are open, and one leaf is a ripe fruit. The label beside it says who it is. */
export function LeadFace({ asks, className = "size-7" }: { asks: boolean; className?: string }) {
  const eyes = asks ? "M29 59a5.5 6 0 0 1 11 0v8a5.5 6 0 0 1-11 0ZM59 59a5.5 6 0 0 1 11 0v8a5.5 6 0 0 1-11 0Z" : "M33 60h4a6 4 0 0 1 0 8h-4a6 4 0 0 1 0-8ZM63 60h4a6 4 0 0 1 0 8h-4a6 4 0 0 1 0-8Z";
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" data-lead={asks ? "asks" : "says"} className={`shrink-0 ${className}`}>
      <path fillRule="evenodd" d={`M35 34h30a27 27 0 0 1 27 27v4a27 27 0 0 1-27 27H35A27 27 0 0 1 8 65v-4A27 27 0 0 1 35 34Z${eyes}`} className="fill-[light-dark(#10593d,#dbfae4)]" />
      <path d="M46 28Q17 30 16 7Q43 4 46 28Z" className="fill-[light-dark(#40a26b,#55c987)]" />
      {asks ? <circle cx="67" cy="16" r="13" className="fill-needs-fill" /> : <path d="M53 28Q51 3 79 4Q79 27 53 28Z" className="fill-[light-dark(#40a26b,#55c987)]" />}
    </svg>
  );
}

/** Words of a worker or the Lead. The frame, its label and the Lead's face are Orchard's, so nothing inside can pass for them. `plain` has no frame, for what the page is about, and if a title right above it is `named` so, the label is only read out. */
export function Said({ by, lead, plain = false, named = false, children }: { by: ReactNode; lead?: "says" | "asks" | undefined; plain?: boolean; named?: boolean; children: ReactNode }) {
  const id = useId();
  if (plain) return <div className="grid max-w-184 grid-cols-[minmax(0,1fr)] gap-1.5 text-[1rem]/[1.6] [&_*]:max-w-none [&_ul]:pl-4.5" role="group" aria-labelledby={id}><p className={named ? "sr-only" : "text-sm text-muted-foreground"} id={id}>{by}</p>{children}</div>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5 border-l-3 border-input py-0.5 pl-3.5 [&_ul]:pl-4.5" role="group" aria-labelledby={id}>
      <p className="flex items-center gap-2 text-sm font-semibold text-muted-foreground" id={id}>{lead && <LeadFace asks={lead === "asks"} />}<span className="min-w-0">{by}</span></p>
      {children}
    </div>
  );
}

/** One line or paragraph with its code and emphasis. */
export function Prose({ text }: { text: string }): ReactNode {
  return (
    <span className="inert" dir="auto">
      {inline(text).map((part, i) => {
        if (part.kind === "code") return <code key={i}><Marks text={part.value} /></code>;
        const body = <Linked key={i} text={part.value} />;
        if (part.kind === "strong") return <strong key={i}>{body}</strong>;
        if (part.kind === "em") return <em key={i}>{body}</em>;
        return body;
      })}
    </span>
  );
}

/** Code as it was written, with what stood behind its fence, such as the name of a file. */
export function Code({ text, label }: { text: string; label?: string | undefined }) {
  const box = useRef<HTMLPreElement>(null);
  const [said, copy] = useCopy(() => { if (box.current) getSelection()?.selectAllChildren(box.current); });
  return (
    <div className="overflow-clip rounded-md border border-border bg-muted">
      <div className="flex min-h-8 items-center gap-2 border-b border-border pl-3 font-mono text-xs text-muted-foreground">
        <span className="min-w-0 flex-1">{label && <Inert text={label} />}</span>
        <span role="status" className="font-sans">{said}</span>
        <Button variant="ghost" size="sm" className="font-sans font-normal" onClick={() => void copy(text)}>Copy</Button>
      </div>
      <pre ref={box} className="overflow-x-auto rounded-none border-0 bg-transparent"><Inert text={text} /></pre>
    </div>
  );
}

export const TABLE = "w-full border-collapse text-left text-sm [&_td]:border-t [&_td]:border-border [&_td]:px-3 [&_td]:py-2 [&_td]:align-top [&_th]:bg-hover [&_th]:px-3 [&_th]:py-2 [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground";

/**
 * A design, a note or what an agent wrote. Headings start below the page's own, so the outline stays in order. `card`
 * can draw a block of code in another way.
 */
export const Doc = memo(function Doc({ text, top, card }: { text: string; top: 2 | 3 | 4 | 5; card?: (text: string) => ReactNode }) {
  const all = blocks(text);
  const highest = all.reduce((least, b) => (b.kind === "heading" ? Math.min(least, b.level) : least), 9);
  let previous = top - 1;
  return (
    <div className="doc">
      {all.map((b, i) => {
        if (b.kind === "heading") {
          previous = Math.min(6, previous + 1, top + b.level - highest);
          const Tag = `h${previous}` as "h2";
          return <Tag key={i}><Prose text={b.text} /></Tag>;
        }
        if (b.kind === "code") return <div key={i}>{card?.(b.text) ?? <Code text={b.text} label={b.label} />}</div>;
        if (b.kind === "table") {
          return (
            <div key={i} className="overflow-x-auto rounded-md border border-border">
              <table className={TABLE}>
                <thead><tr>{b.head.map((cell, n) => <th key={n} scope="col"><Prose text={cell} /></th>)}</tr></thead>
                <tbody>{b.rows.map((row, n) => <tr key={n}>{row.map((cell, m) => <td key={m}><Prose text={cell} /></td>)}</tr>)}</tbody>
              </table>
            </div>
          );
        }
        if (b.kind === "quote") return <blockquote key={i}><Prose text={b.text} /></blockquote>;
        if (b.kind === "paragraph") return <p key={i}><Prose text={b.text} /></p>;
        const List = b.ordered ? "ol" : "ul";
        return (
          <List key={i}>
            {b.items.map((item, n) => (
              <li key={n} className={`depth-${item.depth}`}>
                <span className="marker" aria-hidden={!b.ordered}>{item.marker}</span>
                <Prose text={item.text} />
              </li>
            ))}
          </List>
        );
      })}
    </div>
  );
});
