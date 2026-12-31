import { FileLink } from "../ui/comparison.tsx";
import { openableAddress } from "../ui/chips.ts";
import { useRef, type ReactNode } from "react";
import { cn } from "cn";
import * as paths from "../api/paths.ts";
import type { Changes, Finding, Phase, PhaseResult, Review, ReviewText, Task, Weight } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Tick } from "../components/choice.tsx";
import { Outside } from "../components/icons.tsx";
import { Textarea } from "../components/textarea.tsx";
import { seen } from "../text/inert.ts";
import { useColors } from "../text/colors.ts";
import { ChangedLine, Doc, Inert, OneName, Prose } from "../text/Text.tsx";
import { useCopy } from "../ui/copy.ts";
import { Field, Wait } from "../ui/parts.tsx";
import { useDraft, useRead } from "../ui/use.ts";
import { tooLong } from "../ui/words.ts";
import { Unseen } from "./PullRequest.tsx";
import { diffSnippet, reviewCommentParts, type SnippetLine } from "./pullRequestView.ts";

const HEAD = "review-text";
/** GitHub takes no longer one. */
const LONGEST = 65_536;

export const WEIGHT_BADGE: Record<Weight, { label: string; className: string }> = {
  blocks: { label: "Blocks", className: "bg-destructive-soft text-destructive" },
  matters: { label: "Matters", className: "bg-muted text-foreground" },
  small: { label: "Small", className: "bg-muted text-muted-foreground" },
};

/** Where a finding is and how much it weighs, which stands before its words. */
export function FoundAt({ finding: { place, weight }, phase, changes }: { finding: Pick<Finding, "place" | "weight">; phase?: Phase | undefined; changes?: Changes | undefined }) {
  const badge = WEIGHT_BADGE[weight];
  const known = place && phase && changes && changes.of === changes.to && [...changes.files, ...changes.more].filter((one) => one.path === place.file).length === 1;
  return (
    <>
      {place ? (
        <span className="font-mono text-xs wrap-anywhere">
          {known ? <FileLink path={place.file} at={{ phase }} changes={changes} /> : <OneName text={place.file} />}{place.line !== undefined && <span className="text-muted-foreground">:{place.line}</span>}
        </span>
      ) : (
        <span className="text-xs font-medium text-muted-foreground">General</span>
      )}{" "}
      <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", badge.className)}>{badge.label}</span>
    </>
  );
}

/** A single GitHub-style review comment: file, line, surrounding code lines, and comment words. */
export function FindingCard({ finding, id, phase, changes, code, lead, action, body, chosen = false, children }: {
  phase?: Phase | undefined;
  finding: Finding;
  /** Of its words, for what can be done with it. */
  id?: string;
  changes?: Changes | undefined;
  /** In place of the lines that `changes` has. */
  code?: ReactNode;
  /** Before the place, such as its number. */
  lead?: ReactNode;
  action?: ReactNode;
  body?: ReactNode;
  chosen?: boolean;
  /** Below its words, such as what one decides about it. */
  children?: ReactNode;
}) {
  const { place, text, evidence } = finding;
  const snippet = place?.line !== undefined ? diffSnippet(changes, place.file, place.line) : undefined;
  return (
    <div className={cn("overflow-clip rounded-lg border border-border bg-background", chosen && "border-primary")}>
      <div className="flex items-center justify-between gap-x-2 max-sm:flex-wrap border-b border-border bg-muted px-3 py-1.5 text-sm">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {lead}
          <FoundAt finding={finding} phase={phase} changes={changes} />
        </div>
        {action && <div className="ml-auto shrink-0">{action}</div>}
      </div>
      {code ?? (snippet && <CodeSnippet lines={snippet} path={place!.file} />)}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5 px-3 py-2.5 text-base">
        {body ?? (
          <>
            <p id={id}><Prose text={text} /></p>
            <p className="text-sm text-muted-foreground">Evidence: <Prose text={evidence} /></p>
          </>
        )}
        {children}
      </div>
    </div>
  );
}

const SIGNS = { add: "+", del: "-", ctx: " " };

export function CodeSnippet({ lines, path }: { lines: SnippetLine[]; path: string }) {
  const signed = lines.map((line) => SIGNS[line.kind] + line.text);
  const { box, parts } = useColors(path, signed.join("\n"));
  return (
    <div ref={box} className="overflow-x-auto border-b border-border py-1 font-mono text-xs leading-5" aria-label="Code context">
      {lines.map((line, i) => (
        <div key={i} className={cn(
          "grid grid-cols-[2.75rem_minmax(0,1fr)] px-2",
          line.target ? "bg-accent font-semibold" : line.kind === "add" ? "bg-done-soft" : line.kind === "del" ? "bg-destructive-soft" : undefined,
        )}>
          <span className="select-none pr-2 text-right text-muted-foreground">{line.newNum ?? line.oldNum ?? ""}</span>
          <span className="whitespace-pre"><ChangedLine text={signed[i]!} parts={parts[i]} /></span>
        </div>
      ))}
    </div>
  );
}

/** Reply composer opened directly once a pull request review is accepted. */
export function ReviewTextPart({ task }: { task: Task }) {
  const phase = task.phaseDetails.at(-1);
  const result = phase?.result;
  if (!task.review || !phase || result?.decision?.kind !== "accepted") return null;
  return (
    <section className={cardVariants()} aria-labelledby={HEAD}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={HEAD} tabIndex={-1} className="text-lg font-semibold">Send review comments</h3>
        {openableAddress(task.review.link)?.startsWith(`https://${task.review.host}/`) && (
          <a href={task.review.link} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center gap-1 text-sm font-medium text-primary touch:min-h-touch">
            Open #{task.review.id.name} on GitHub <Outside className="size-3.5" />
          </a>
        )}
      </div>
      <Prepared task={task} phase={phase} result={result} review={task.review} draft={`review text ${result.id}`} />
    </section>
  );
}

function Prepared({ task, phase, result, review, draft }: { task: Task; phase: Phase; result: PhaseResult; review: Review; draft: string }) {
  const reviewText = useRead(paths.read.reviewText(task.id));
  const changes = useRead(paths.read.changes(phase.id, result.commit)).value;
  return (
    <Wait of={reviewText} what="review comments">
      {(of) => <Text of={of} result={result} phase={phase} changes={changes?.of === result.commit ? changes : undefined} review={review} draft={draft} />}
    </Wait>
  );
}

/** The Host begins each finding with its weight and place, which stand above the code already. */
const withoutPlace = (read: string) => (read.includes("\n\n") ? read.slice(read.indexOf("\n\n") + 2) : read);

function removePart(text: string, part: string): string {
  const wrapped = `\n\n${text}\n\n`;
  const target = `\n\n${part}\n\n`;
  if (!wrapped.includes(target)) return text;
  return wrapped.replace(target, "\n\n").replace(/^\n\n/, "").replace(/\n\n$/, "");
}

function Text({ of, result, phase, changes, review, draft }: { of: ReviewText; phase: Phase; result: PhaseResult; changes: Changes | undefined; review: Review; draft: string }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [said, copy] = useCopy(() => box.current?.select());
  const theirs = review.whose === "others_copy";
  const proposed = [of.start, ...(theirs ? [] : of.parts.map((part) => part.text)), of.end].join("\n\n");
  const [text = proposed, keep] = useDraft<string>(draft);
  const write = (next: string) => keep(next === proposed ? undefined : next);
  const has = (part: string) => `\n\n${text}\n\n`.includes(`\n\n${part}\n\n`);
  const toggle = (part: string, include: boolean) => {
    if (include) {
      if (has(part)) return;
      write(text.endsWith(of.end) ? `${text.slice(0, -of.end.length)}${part}\n\n${of.end}` : text ? `${text}\n\n${part}` : part);
    } else {
      write(removePart(text, part));
    }
  };
  const comments = reviewCommentParts(result, of.parts);
  const problem = tooLong("The review text", text, LONGEST);
  const hidden = seen(text) !== text;
  return (
    <>
      <p className="text-sm text-muted-foreground">
        A model wrote these after reading what {review.author === undefined ? "somebody else" : <Inert text={review.author} />} wrote.{theirs && <> <b className="font-semibold text-foreground">It comes from a fork, so nothing is chosen for you.</b></>}
      </p>
      {comments.length > 0 && (
        <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-3" aria-label="Review comments">
          {comments.map((item) => {
            const checked = has(item.part.text);
            const include = (
              <Tick checked={checked} onTick={(yes) => toggle(item.part.text, yes)}>Include</Tick>
            );
            if (item.kind === "finding") {
              return (
                <li key={item.index}>
                  <FindingCard finding={item.finding} phase={phase} changes={changes} action={include} body={<Doc text={withoutPlace(item.part.read)} top={5} />} />
                </li>
              );
            }
            return (
              <li key={item.index} className="overflow-clip rounded-lg border border-border bg-background">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted px-3 py-1.5 text-sm">
                  <span className="font-semibold">{item.kind === "gaps" ? "Not checked" : "Summary"}</span>
                  {include}
                </div>
                <div className="px-3 py-2.5"><Doc text={item.part.read} top={5} /></div>
              </li>
            );
          })}
        </ul>
      )}
      <Field label="Comment for GitHub">
        {(ids) => <Textarea {...ids} ref={box} rows={10} value={text} onChange={(e) => write(e.target.value)} />}
      </Field>
      <Unseen title="" text={text} clear={() => write(seen(text))} />
      {problem && <p className="note bad">{problem}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button aria-disabled={hidden || Boolean(problem)} onClick={() => { if (!hidden && !problem) void copy(text); }}>Copy review</Button>
        <span className="text-sm text-muted-foreground" role="status">{said}</span>
      </div>
    </>
  );
}
