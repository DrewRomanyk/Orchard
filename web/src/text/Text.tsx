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

/** The Lead's face. While it `asks` the owner for a decision its eyes are open, and one leaf is a ripe fruit. The label beside it says who it is. */
export function LeadFace({ asks }: { asks: boolean }) {
  const eyes = asks ? "M29 59a5.5 6 0 0 1 11 0v8a5.5 6 0 0 1-11 0ZM59 59a5.5 6 0 0 1 11 0v8a5.5 6 0 0 1-11 0Z" : "M33 60h4a6 4 0 0 1 0 8h-4a6 4 0 0 1 0-8ZM63 60h4a6 4 0 0 1 0 8h-4a6 4 0 0 1 0-8Z";
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" data-lead={asks ? "asks" : "says"} className="size-7 shrink-0">
      <path fillRule="evenodd" d={`M35 34h30a27 27 0 0 1 27 27v4a27 27 0 0 1-27 27H35A27 27 0 0 1 8 65v-4A27 27 0 0 1 35 34Z${eyes}`} className="fill-[light-dark(#10593d,#dbfae4)]" />
      <path d="M46 28Q17 30 16 7Q43 4 46 28Z" className="fill-[light-dark(#40a26b,#55c987)]" />
      {asks ? <circle cx="67" cy="16" r="13" className="fill-needs-fill" /> : <path d="M53 28Q51 3 79 4Q79 27 53 28Z" className="fill-[light-dark(#40a26b,#55c987)]" />}
    </svg>
  );
}

/** Words of a worker or the Lead. The frame, its label and the Lead's face are Orchard's, so nothing inside can pass for them. `plain` has no frame, for what the page is about. */
export function Said({ by, lead, plain = false, children }: { by: string; lead?: "says" | "asks" | undefined; plain?: boolean; children: ReactNode }) {
  const id = useId();
  if (plain) return <div className="grid max-w-184 grid-cols-[minmax(0,1fr)] gap-1.5 text-[1rem]/[1.6] [&_*]:max-w-none [&_ul]:pl-4.5" role="group" aria-labelledby={id}><p className="text-sm text-muted-foreground" id={id}>{by}</p>{children}</div>;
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
