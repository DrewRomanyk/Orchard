import { memo, useId, type ReactNode } from "react";
import { cn } from "cn";
import { blocks, inline, inName, pieces, plain, type Piece } from "./inert.ts";

function Marks({ text, of = pieces }: { text: string; of?: (text: string) => Piece[] }): ReactNode {
  return of(text).map((p, i) =>
    p.kind === "text" ? p.value : (
      <span key={i} className="mark" title={`Hidden character ${p.name}`}>{p.value}</span>
    ),
  );
}

/** Any text Orchard did not write itself. Line breaks are kept. */
export const Inert = memo(function Inert({ text }: { text: string }) {
  return <span className="inert" dir="auto"><Marks text={text} /></span>;
});

/** The name of a file or of anything else that a stranger may have named. It is never more than one line of text. */
export const OneName = ({ text }: { text: string }) => <span className="inert" dir="auto"><Marks text={text} of={inName} /></span>;

/** A name on one line, cut off at its end in the direction it is read. */
export function OneLine({ text, className }: { text: string; className?: string }) {
  return <span title={plain(text)} className={cn("min-w-0 [&_.inert]:block [&_.inert]:truncate [&_.inert]:text-left", className)}><Inert text={text} /></span>;
}

/** Words of a worker or the Lead. The frame and its label are Orchard's, so nothing inside can pass for either. */
export function Said({ by, children }: { by: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5 border-l-3 border-input py-0.5 pl-3.5 [&_ul]:pl-4.5" role="group" aria-labelledby={id}>
      <p className="text-sm font-semibold text-muted-foreground" id={id}>{by}</p>
      {children}
    </div>
  );
}

/** One line or paragraph with its code and emphasis. */
export function Prose({ text }: { text: string }): ReactNode {
  return (
    <span className="inert" dir="auto">
      {inline(text).map((part, i) => {
        const body = <Marks key={i} text={part.value} />;
        if (part.kind === "strong") return <strong key={i}>{body}</strong>;
        if (part.kind === "em") return <em key={i}>{body}</em>;
        if (part.kind === "code") return <code key={i}>{body}</code>;
        return body;
      })}
    </span>
  );
}

/** A design, a note or what a worker wrote. Headings start below the page's own, so the outline stays in order. */
export const Doc = memo(function Doc({ text, top }: { text: string; top: 2 | 3 | 4 | 5 }) {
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
        if (b.kind === "code") return <pre key={i}>{b.label && <b className="label"><Inert text={b.label} />{"\n"}</b>}<Inert text={b.text} /></pre>;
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
