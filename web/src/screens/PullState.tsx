import { Address, LinkOutside } from "./OpenLink.tsx";
import { cn } from "cn";
import { Inert } from "../text/Text.tsx";
import type { PrCheck, PrData, PrReview, PrState } from "./pullRequestView.ts";

// What only a pull request has within the frame of an artifact: its state, its checks and its reviewers.

export const PR_BADGE: Record<PrState, { label: string; className: string }> = {
  draft: { label: "Draft", className: "bg-muted text-muted-foreground" },
  open: { label: "Open", className: "bg-working-soft text-working" },
  merged: { label: "Merged", className: "bg-done-soft text-done" },
  closed: { label: "Closed", className: "bg-destructive-soft text-destructive" },
};

export const PrBadge = ({ state }: { state: PrState }) => <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold", PR_BADGE[state].className)}>{PR_BADGE[state].label}</span>;

const CHECK_SIGN: Record<PrCheck["state"], { glyph: string; label: string; className: string }> = {
  passed: { glyph: "✓", label: "Passed", className: "text-done" },
  failed: { glyph: "✕", label: "Failed", className: "text-destructive" },
  running: { glyph: "◌", label: "Running", className: "text-working" },
  missing: { glyph: "–", label: "Pending", className: "text-muted-foreground" },
  skipped: { glyph: "–", label: "Skipped", className: "text-muted-foreground" },
};

export function ChecksList({ checks, pull }: { checks: PrCheck[]; pull: string | undefined }) {
  return (
    <section aria-label="Checks" className="grid grid-cols-[minmax(0,1fr)] border-b border-border px-4 py-2.5 last:border-b-0">
      <p className="text-sm font-semibold">Checks</p>
      <ul className="grid list-none divide-y divide-border/60">
        {checks.map((check, i) => {
          const sign = CHECK_SIGN[check.state] ?? CHECK_SIGN.missing;
          const note = check.state === "failed"
            ? `${check.required ? "Required" : "Optional"} · failed`
            : check.state === "running"
            ? `${check.required ? "Required · " : ""}running`
            : check.state === "skipped" ? "Skipped"
            : check.state === "missing" ? "Pending"
            : "Passed";
          return (
            <li key={`${check.workflow ?? ""}-${check.name}-${i}`} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className={cn("w-3.5 shrink-0 text-center font-bold", sign.className)}>{sign.glyph}</span>
                <span className="sr-only">{sign.label}: </span>
                {check.link ? (
                  <span className="grid min-w-0">{(!pull || !check.link.startsWith(pull + "/checks?")) && <Address url={check.link} />}<LinkOutside url={check.link} className="link min-h-6 min-w-0 truncate text-left font-medium text-foreground touch:min-h-touch"><Inert text={check.name} /></LinkOutside></span>
                ) : (
                  <span className="truncate font-medium"><Inert text={check.name} /></span>
                )}
              </span>
              <span className={cn("shrink-0 text-xs", check.state === "failed" ? "font-semibold text-destructive" : check.state === "running" ? "text-working" : "text-muted-foreground")}>
                {note}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function reviewSign(review: PrReview, unapproved: string[]): { glyph: string; label: string; status: string; className: string } {
  if (review.state === "approved" && review.current) return { glyph: "✓", label: "Approved", status: "Approved", className: "text-done" };
  if (review.state === "approved") return { glyph: "○", label: "Approved earlier", status: "Approved earlier commit", className: "text-muted-foreground" };
  if (review.state === "changes_requested") return { glyph: "✕", label: "Changes requested", status: "Changes requested", className: "text-destructive" };
  if (review.state === "dismissed") return { glyph: "–", label: "Dismissed", status: "Dismissed", className: "text-muted-foreground" };
  const waiting = unapproved.includes(review.by);
  return { glyph: "○", label: "Commented", status: waiting ? "Commented · approval needed" : "Commented", className: "text-muted-foreground" };
}

export function ReviewersList({ data, pull }: { data: PrData; pull: string | undefined }) {
  return (
    <section aria-label="Reviewers" className="grid grid-cols-[minmax(0,1fr)] border-b border-border px-4 py-2.5 last:border-b-0">
      <p className="text-sm font-semibold">Reviewers</p>
      <ul className="grid list-none divide-y divide-border/60">
        {data.reviews.map((review) => {
          const sign = reviewSign(review, data.unapproved);
          return (
            <li key={review.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className={cn("w-3.5 shrink-0 text-center font-bold", sign.className)}>{sign.glyph}</span>
                <span className="sr-only">{sign.label}: </span>
                {review.link ? (
                  <span className="grid min-w-0">{(!pull || !review.link.startsWith(pull + "#")) && <Address url={review.link} />}<LinkOutside url={review.link} className="link min-h-6 min-w-0 truncate text-left font-medium text-foreground touch:min-h-touch">
                    <Inert text={review.by} />{review.app && " (app)"}
                  </LinkOutside></span>
                ) : (
                  <span className="truncate font-medium"><Inert text={review.by} />{review.app && " (app)"}</span>
                )}
              </span>
              <span className={cn("shrink-0 text-xs", review.state === "changes_requested" ? "font-semibold text-destructive" : "text-muted-foreground")}>
                {sign.status}
              </span>
            </li>
          );
        })}
        {data.awaited.map((person) => (
          <li key={`awaited-${person.name}`} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden="true" className="w-3.5 shrink-0 text-center font-bold text-muted-foreground">○</span>
              <span className="sr-only">Waiting: </span>
              <span className="truncate font-medium"><Inert text={person.name} /></span>
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">Waiting for review</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
