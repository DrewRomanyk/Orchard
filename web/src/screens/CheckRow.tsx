import type { ReactNode } from "react";
import { Button } from "../components/button.tsx";
import { Tick } from "../components/choice.tsx";
import { Close } from "../components/icons.tsx";
import { Fold } from "../components/setting.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { CommandWords, Field } from "../ui/parts.tsx";
import { commandOf, type Typed } from "./projectDraft.ts";

/** What the page calls it, also before it has a name. */
export const calledOf = ({ name }: Typed, n: number): ReactNode => (name.trim() ? <Inert text={name.trim()} /> : `check ${n}`);

/** One check, its name and command as the owner writes them. `children` is what else one can do with it. */
export function CheckRow({ n, check, written, edit, remove, children }: {
  n: number; check: Typed; written: boolean; edit: (next: Partial<Typed>) => void; remove: () => void; children?: ReactNode;
}) {
  const command = commandOf(check);
  const name = plain(check.name.trim()) || `check ${n}`;
  return (
    <Fold id={`row-${check.id}`} name={check.name.trim() ? calledOf(check, n) : "New check"} says={check.line.trim() && <><code><Inert text={check.line} /></code>{check.loopback && ", with this computer’s own network"}</>} called={name} written={written}
      also={<Button variant="ghost" size="icon" aria-label={`Remove ${name}`} title="Remove" onClick={remove}><Close /></Button>}>
      {() => (
        <>
          <div className="grid gap-3 @lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div className="field">
              <label htmlFor={`check-${check.id}`}>Name of check {n}</label>
              <input id={`check-${check.id}`} value={check.name} autoComplete="off" onChange={(e) => edit({ name: e.target.value })} />
            </div>
            <Field label={`Command of check ${n}`}>
              {(ids) => <input {...ids} value={check.line} spellCheck={false} autoComplete="off" onChange={(e) => edit({ line: e.target.value })} />}
            </Field>
          </div>
          {command.command.length > 0 ? <CommandWords command={command.command} /> : <p className="text-sm text-muted-foreground">One program with its arguments. For shell signs such as && and |, write <code>sh -c '…'</code>.</p>}
          <div>
            <Tick checked={check.loopback} onTick={(loopback) => edit({ loopback })}>May use this computer’s own network</Tick>
            {check.loopback && (
              <p className="pl-7.5 text-sm text-muted-foreground">
                For tests that open a port. If Orchard runs on a Mac, the check can then reach every program that listens on that Mac,
                such as a database, and other computers can reach the check if it listens on all addresses. If Orchard runs on Linux,
                this changes nothing: a check reaches only servers that it starts itself.
              </p>
            )}
          </div>
          {children}
        </>
      )}
    </Fold>
  );
}
