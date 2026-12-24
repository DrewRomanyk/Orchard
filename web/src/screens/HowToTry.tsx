import type { ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { HowToTry, Project, SetHowToTry } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Inert } from "../text/Text.tsx";
import { Fields, useEdit } from "../ui/form.tsx";
import { Act, CommandWords, Facts, Field } from "../ui/parts.tsx";
import { useNothingShown, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useHost, type Change } from "../ui/use.ts";
import { joinCommand, splitCommand } from "../ui/words.ts";

/** As the owner types it. */
interface Typed { line: string; opens: string; note: string }

const typedOf = (how: HowToTry | undefined): Typed => ({ line: joinCommand(how?.command ?? []), opens: how?.opens ?? "/", note: how?.note ?? "" });
const trimmed = ({ line, opens, note }: Typed): Typed => ({ line: joinCommand(splitCommand(line)), opens: opens.trim(), note: note.trim() });
const sent = ({ line, opens, note }: Typed): HowToTry => ({ command: splitCommand(line), opens, ...(note && { note }) });

const SHELLS = /(?:^|\/)(?:sh|bash|zsh|dash|fish)$/;
const EXAMPLE = "sh -c 'npm ci && exec node_modules/.bin/vite --host 127.0.0.1 --port $PORT'";

/** Nothing puts the port there without a shell. */
const isLeftAsTyped = ([program = "", ...more]: string[]) => !SHELLS.test(program) && more.some((word) => /\$\{?PORT\b/.test(word)) && !more.some((word) => SHELLS.test(word));

function missing({ line, opens, note }: Typed, had: boolean): string | undefined {
  const command = splitCommand(line);
  return !command.length ? had ? "Enter the command. To take it away, remove it below." : "Enter the command first."
    : command.some((word) => !word.trim()) ? "No argument can be empty."
    : isLeftAsTyped(command) ? "Put a shell around the command, as in the example."
    : !/^\/(?!\/)[^\s\\]*$/.test(opens) ? "The address to open starts with one /, such as /needs, and has no spaces."
    : [...note].length > 200 ? "The line beside the link has at most 200 characters."
    : undefined;
}

/** How the owner opens the page of a result. It is no check, so it is saved by itself and touches no task. */
export function HowToTryPart({ project, className }: { project: Project; className: string }) {
  const key = `how to try ${project.id}`;
  const path = paths.project(project.id) + "/how-to-try";
  const host = useHost();
  const { howToTry } = project;
  const change = useChange();
  const remove = useChange();
  const { now, wanted, nothing, arrived, outdated, written, edit, goOn, drop } = useEdit(key, typedOf(howToTry), trimmed, change);
  const command = splitCommand(now.line);
  const send = (by: typeof change, body: Omit<SetHowToTry, "requestId">, say: string, sent?: string) =>
    void by.send<Project, SetHowToTry>(path, body, {
      say, focus: "try", ...(sent && { sent }),
      done: (answer) => host.renew(paths.read.projects, (all) => all.map((p) => (p.id === answer.id ? answer : p))),
    });
  return (
    <section aria-labelledby="try" className={className}>
      <h2 id="try" tabIndex={-1} className="text-lg font-semibold">Trying a result</h2>
      <p className="text-muted-foreground">
        If this project has a page, you can open it as a result changes it, before you accept that result. For that, Orchard needs
        the program that serves the page. Saving it here starts nothing, and it is no check.
      </p>
      <ul className="grid list-disc gap-1 pl-5.5 text-muted-foreground">
        <li>It has to listen on the port that Orchard gives it in <code>PORT</code>, at the address <code>127.0.0.1</code>.</li>
        <li>It has to stay in the foreground, as a program does that you end with Ctrl+C.</li>
        <li>It reaches nothing else: no internet, no database and no second server.</li>
        <li>It starts in a fresh copy with only what is committed. As for a check, it installs its packages first, and its downloads have to be there already.</li>
      </ul>
      <p className="text-muted-foreground">An example, for a page made with npm and Vite:</p>
      <p><code>{EXAMPLE}</code></p>
      <p className="text-muted-foreground">
        Only a shell puts the port in place of <code>$PORT</code>, so <code>sh -c '…'</code> stands around it. A program that reads <code>PORT</code> by
        itself needs no shell.
      </p>
      {arrived && <p role="status" className="note">What you wrote is saved.</p>}
      {outdated && <Newer saved={howToTry} keep={() => { goOn(); focusOn("save-try"); }} drop={() => { drop(); focusOn("save-try"); }} />}
      <Fields change={change} className="gap-3">
        <Field label="Command that serves the page">
          {(ids) => <input {...ids} value={now.line} spellCheck={false} autoComplete="off" onChange={(e) => edit({ line: e.target.value })} />}
        </Field>
        <CommandWords command={command} />
        {isLeftAsTyped(command) && <p>Nothing puts the port in place of <code>$PORT</code> here. Write <code>sh -c '…'</code> around the command.</p>}
        <Field label="Address to open" hint="What comes after the name and the port. / is the first page.">
          {(ids) => <input {...ids} value={now.opens} spellCheck={false} autoComplete="off" onChange={(e) => edit({ opens: e.target.value })} />}
        </Field>
        <Field label="A line beside the link, if you want one" hint="Such as what the page does not show: “This is sample data.”">
          {(ids) => <input {...ids} value={now.note} autoComplete="off" onChange={(e) => edit({ note: e.target.value })} />}
        </Field>
      </Fields>
      <div id="save-try" tabIndex={-1}>
        <Act change={change} shown={useNothingShown()} off={outdated ? "First decide what counts, above." : nothing ? "Nothing is changed." : missing(wanted, Boolean(howToTry))}
          onAct={() => send(change, { howToTry: sent(wanted), ...(howToTry && { was: howToTry }) }, "Saved. Nothing has started.", key)}>Save how to try it</Act>
      </div>
      {written && !outdated && (
        <Button variant="link" className="justify-self-start px-0" onClick={() => { drop(); focusOn("save-try"); }}>Drop what I wrote here</Button>
      )}
      {howToTry && !written && (
        <Remove was={howToTry} change={remove} onRemove={(was) => send(remove, { was }, "Removed. Nothing can be tried now.")} />
      )}
    </section>
  );
}

function Remove({ was, change, onRemove }: { was: HowToTry; change: Change; onRemove: (was: HowToTry) => void }) {
  const shown = useShown({ was }, { was: "the command, its address or its line" });
  return <Act change={change} shown={shown} onAct={(seen) => onRemove(seen.was)}>Remove this command</Act>;
}

const rows = ({ command, opens, note }: HowToTry): [string, ReactNode][] => [
  ["Command", <code><Inert text={joinCommand(command)} /></code>], ["Opens", <code><Inert text={opens} /></code>], ["Beside it", note ? <Inert text={note} /> : "Nothing"],
];

/** Somebody saved another command since the owner began to write. */
function Newer({ saved, keep, drop }: { saved: HowToTry | undefined; keep: () => void; drop: () => void }) {
  return (
    <div role="group" aria-label="Changed since you began" className="grid grid-cols-[minmax(0,1fr)] gap-2.5 border-y border-border py-3">
      <p role="status"><b>This changed since you began to write.</b> {saved ? "Saved now is:" : "The command was removed."}</p>
      {saved && <Facts rows={rows(saved)} />}
      <p>If you go on, everything becomes what you wrote below.</p>
      <div className="btns">
        <Button variant="outline" onClick={keep}>Go on with what I wrote</Button>
        <Button variant="outline" onClick={drop}>{saved ? "Take the saved one" : "Leave it removed"}</Button>
      </div>
    </div>
  );
}
