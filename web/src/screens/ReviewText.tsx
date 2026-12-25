import { useRef } from "react";
import * as paths from "../api/paths.ts";
import type { Review, ReviewText, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Textarea } from "../components/textarea.tsx";
import { seen } from "../text/inert.ts";
import { Doc, Inert, Said } from "../text/Text.tsx";
import { Field, useCopy, Wait } from "../ui/parts.tsx";
import { focusOn, useDraft, useRead } from "../ui/use.ts";
import { tooLong } from "../ui/words.ts";
import { Unseen } from "./PullRequest.tsx";
import { Link } from "./Review.tsx";

const HEAD = "review-text";
/** GitHub takes no longer one. */
const LONGEST = 65_536;

/**
 * The same words, with the place as it stands in the result. Its link is the only one that a part can have, because the
 * Host breaks those of the reviewer apart.
 */
const toRead = (part: string) => part.replace(/^(\*\*[^*\n]+\*\*) \[(`[^`\n]+`(?:, line \d+)?)\]\([^()\s]+\)/, "$1 $2");

/** What the owner can take from an accepted review to its pull request. Only they put it there. */
export function ReviewTextPart({ task, open, look }: { task: Task; open: boolean; look: (open: boolean) => void }) {
  const result = task.phaseDetails.at(-1)?.result;
  if (!task.review || result?.decision?.kind !== "accepted") return null;
  const turn = (open: boolean) => { look(open); focusOn(HEAD); };
  return (
    <section className={cardVariants()} aria-labelledby={HEAD}>
      <h3 id={HEAD} tabIndex={-1} className="text-lg font-semibold">Tell the author</h3>
      {open ? <Prepared task={task} review={task.review} draft={`review text ${result.id}`} leave={() => turn(false)} /> : (
        <>
          <p>Orchard can prepare a text from this review. You read it, change it, copy it and put it at the pull request yourself.</p>
          <Button className="justify-self-start" onClick={() => turn(true)}>Prepare the text…</Button>
          <p className="text-sm text-muted-foreground">Orchard sends nothing to GitHub.</p>
        </>
      )}
    </section>
  );
}

function Prepared({ task, review, draft, leave }: { task: Task; review: Review; draft: string; leave: () => void }) {
  return (
    <Wait of={useRead(paths.read.reviewText(task.id))} what="the text">
      {(of) => <Text of={of} review={review} draft={draft} leave={leave} />}
    </Wait>
  );
}

function Text({ of, review, draft, leave }: { of: ReviewText; review: Review; draft: string; leave: () => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [said, copy] = useCopy(() => box.current?.select());
  const theirs = review.whose === "others_copy";
  const proposed = [of.start, ...(theirs ? [] : of.parts), of.end].join("\n\n");
  const [text = proposed, keep] = useDraft<string>(draft);
  const write = (next: string) => keep(next === proposed ? undefined : next);
  const has = (part: string) => `\n\n${text}\n\n`.includes(`\n\n${part}\n\n`);
  const add = (part: string) => write(text.endsWith(of.end) ? `${text.slice(0, -of.end.length)}${part}\n\n${of.end}` : `${text}\n\n${part}`);
  const problem = tooLong("The text", text, LONGEST);
  const hidden = seen(text) !== text;
  return (
    <>
      <p className="note"><b>A model wrote this after reading what {review.author === undefined ? "somebody else" : <Inert text={review.author} />} wrote.</b> It can say what they wanted it to say.</p>
      {theirs && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
          <p>This pull request comes from somebody else’s copy, so nothing is chosen for you. Read each part, and add those that you stand behind.</p>
          <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-3" aria-label="Parts of the review">
            {of.parts.map((part, i) => (
              <li key={i} className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
                <Said by={`Part ${i + 1} of ${of.parts.length}`}><Doc text={toRead(part)} top={5} /></Said>
                <Button variant="outline" size="sm" className="justify-self-start" aria-disabled={has(part)} onClick={() => { if (!has(part)) add(part); }}>
                  {has(part) ? `Part ${i + 1} is in the text` : `Add part ${i + 1}`}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Field label="Text for the pull request" hint="Orchard took words of the reviewer apart that would call somebody or do something at GitHub. What you write stays as it is.">
        {(ids) => <Textarea {...ids} ref={box} rows={14} value={text} onChange={(e) => write(e.target.value)} />}
      </Field>
      <Unseen title="" text={text} clear={() => write(seen(text))} />
      {problem && <p className="note bad">{problem}</p>}
      <div className="btns">
        <Button aria-disabled={hidden} onClick={() => { if (!hidden) void copy(text); }}>Copy the text</Button>
        <Button variant="outline" onClick={leave}>Not now</Button>
        <span className="text-sm text-muted-foreground" role="status">{said}</span>
      </div>
      <p className="text-sm text-muted-foreground">Then put it there yourself: <Link host={review.host} link={review.link} /></p>
    </>
  );
}
