import { useEffect, useId, useRef, type ReactNode } from "react";
import type { Loaded } from "../api/host.ts";
import { Inert } from "../text/Text.tsx";
import { plain } from "../text/inert.ts";
import { useStatus, type Change } from "./use.ts";
import { clock } from "./words.ts";

/**
 * A button that asks the Host for something. It stays focusable while it cannot be used, so the
 * reason can be read. `off` is that reason.
 */
export function Act({ children, onAct, change, off, look = "plain" }: {
  children: ReactNode;
  onAct: () => void;
  change: Change;
  off?: string | false | undefined;
  look?: "go" | "plain" | "stop";
}) {
  const { online } = useStatus();
  const id = useId();
  const reason = online ? off : "Off until Orchard answers again.";
  const disabled = Boolean(reason) || change.busy;
  return (
    <span className="act">
      <button
        type="button"
        className={`btn ${look}`}
        aria-disabled={disabled}
        aria-describedby={reason ? id : undefined}
        onClick={() => disabled || onAct()}
      >
        {children}
      </button>
      {reason && <span className="hint" id={id}>{reason}</span>}
      {change.busy && <span className="hint" role="status">Sending…</span>}
    </span>
  );
}

export function When({ at }: { at: string }) {
  return <time dateTime={at}>{clock(at)}</time>;
}

/** The page's own heading. It takes the focus when the page opens, and names the tab. */
export function Title({ children, name, focus = true }: { children: ReactNode; name: string; focus?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) heading.current?.focus({ preventScroll: true });
  }, [focus]);
  useEffect(() => {
    document.title = `${plain(name)} · Orchard`;
    return () => void (document.title = "Orchard");
  }, [name]);
  return <h1 ref={heading} tabIndex={-1}>{children}</h1>;
}

export function Wait<T>({ of, children, what }: { of: Loaded<T>; what: string; children: (value: T) => ReactNode }) {
  if (of.value !== undefined) return children(of.value);
  if (of.refusal) return <p className="note"><Inert text={of.refusal.message} /></p>;
  return <p className="quiet" aria-busy="true">Loading {what}…</p>;
}

export function More({ title, children, open }: { title: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details open={open}>
      <summary>{title}</summary>
      <div className="more">{children}</div>
    </details>
  );
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="facts">
      {rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

export function Field({ label, hint, children }: {
  label: string;
  hint?: ReactNode;
  children: (ids: { id: string; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <p className="quiet" id={id + "h"}>{hint}</p>}
      {children(hint ? { id, "aria-describedby": id + "h" } : { id })}
    </div>
  );
}

/** Moves the focus once the page has caught up with a change. */
export function focusOn(id: string): void {
  setTimeout(() => document.getElementById(id)?.focus({ preventScroll: false }), 60);
}
