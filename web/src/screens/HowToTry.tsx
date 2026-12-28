import { useId, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { HowToTry, Project, ProposedToTry, SetHowToTry } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Fold } from "../components/setting.tsx";
import { Inert } from "../text/Text.tsx";
import { Fields, useEdit } from "../ui/form.tsx";
import { Act, CommandWords, Facts, Field, More } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useNothingShown, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useHost, type Change } from "../ui/use.ts";
import { joinCommand, splitCommand } from "../ui/words.ts";
import { cannotWork, howOf, missing, trimmed, typedOf } from "./tryDraft.ts";

const EXAMPLE = "sh -c 'npm ci && exec node_modules/.bin/vite --host 127.0.0.1 --port $PORT'";

/** How the owner opens the page of a result. It is no check, so it is saved by itself and touches no task. */
export function HowToTryPart({ project }: { project: Project }) {
  const { howToTry } = project;
  const [draft] = useDraft(howToTryDraft(project.id));
  return (
    <Fold id="try" name="Trying a result" called="how a result is tried" written={draft !== undefined}
      says={howToTry ? <code><Inert text={joinCommand(howToTry.command)} /></code> : project.proposedToTry ? "A worker proposes how. Nothing runs before you agree." : "Not set up. With it you can open the page of a result before you accept it."}>
      {() => <Form project={project} />}
    </Fold>
  );
}

export const howToTryDraft = (project: string) => `how to try ${project}`;

function Form({ project }: { project: Project }) {
  const key = howToTryDraft(project.id);
  const path = paths.project(project.id) + "/how-to-try";
  const host = useHost();
  const { howToTry } = project;
  const change = useChange();
  const remove = useChange();
  const { now, wanted, nothing, arrived, outdated, written, edit, goOn, drop } = useEdit(key, typedOf(howToTry), trimmed, change);
  const command = splitCommand(now.line);
  const wrong = cannotWork(command);
  // What the owner's own tap removed is no news to them.
  const newer = outdated && !remove.busy;
  const send = (by: typeof change, body: Omit<SetHowToTry, "requestId">, say: string, sent?: string) =>
    void by.send<Project, SetHowToTry>(path, body, {
      say, focus: "try", ...(sent && { sent }),
      done: (answer) => host.renew(paths.read.projects, (all) => all.map((p) => (p.id === answer.id ? answer : p))),
    });
  return (
    <>
      {!howToTry && project.proposedToTry && <Proposed proposed={project.proposedToTry} onTake={(howToTry) => send(change, { howToTry }, "Saved. Now you can try a result.")} change={change} />}
      <p>
        Trying a result runs code that an agent wrote. It is closed off from your files and from the internet. Saving the program that
        serves the page starts nothing, and it is no check.
      </p>
      <More title="What the command has to do, with an example">{() => (
        <>
          <ul className="grid list-disc gap-1 pl-5.5 text-muted-foreground">
            <li>The program has to listen on the port that Orchard gives it in <code>PORT</code>, at the address <code>127.0.0.1</code>.</li>
            <li>It has to stay in the foreground, as a program does that you end with Ctrl+C.</li>
            <li>It reaches nothing else: no internet, no database and no second server.</li>
            <li>
              It starts in a fresh copy with only what is committed, and nothing is installed there. So the command has to install the
              packages first, as in the example, from downloads that are on this computer already.
              For some tools you prepare those once, see <code>docs/prepare-downloads.md</code>.
            </li>
          </ul>
          <p className="text-muted-foreground">An example, for a page made with npm and Vite:</p>
          <p><code>{EXAMPLE}</code></p>
          <p className="text-muted-foreground">
            Only a shell puts the port in place of <code>$PORT</code>, so <code>sh -c '…'</code> stands around it. A program that reads <code>PORT</code> by
            itself needs no shell.
          </p>
        </>
      )}</More>
      {arrived && <p role="status" className="note">What you wrote is saved.</p>}
      {newer && <Newer saved={howToTry} keep={() => { goOn(); focusOn("save-try"); }} drop={() => { drop(); focusOn("save-try"); }} />}
      <Fields change={remove.busy ? remove : change} className="gap-3">
        <Field label="Command that serves the page">
          {(ids) => <input {...ids} value={now.line} spellCheck={false} autoComplete="off" onChange={(e) => edit({ line: e.target.value })} />}
        </Field>
        <CommandWords command={command} />
        {wrong && <p><Inert text={wrong} /></p>}
        <Field label="Address to open" hint="What comes after the name and the port. / is the first page.">
          {(ids) => <input {...ids} value={now.opens} spellCheck={false} autoComplete="off" onChange={(e) => edit({ opens: e.target.value })} />}
        </Field>
        <Field label="A line beside the link, if you want one" hint="Such as what the page does not show: “This is sample data.”">
          {(ids) => <input {...ids} value={now.note} autoComplete="off" onChange={(e) => edit({ note: e.target.value })} />}
        </Field>
      </Fields>
      <div id="save-try" tabIndex={-1}>
        <Act change={change} shown={useNothingShown()} off={newer ? "First decide what counts, above." : nothing ? "Nothing is changed." : missing(wanted, Boolean(howToTry))}
          onAct={() => send(change, { howToTry: howOf(wanted), ...(howToTry && { was: howToTry }) }, "Saved. Nothing has started.", key)}>Save how to try it</Act>
      </div>
      {written && !outdated && (
        <Button variant="link" className="justify-self-start px-0" onClick={() => { drop(); focusOn("save-try"); }}>Discard changes</Button>
      )}
      {howToTry && !outdated && (!written || !command.length) && (
        <Remove was={howToTry} change={remove} onRemove={(was) => send(remove, { was }, "Removed. Nothing can be tried now.", key)} />
      )}
    </>
  );
}

function Remove({ was, change, onRemove }: { was: HowToTry; change: Change; onRemove: (was: HowToTry) => void }) {
  const shown = useShown({ was }, { was: "the command, its address or its line" });
  return <Act change={change} shown={shown} onAct={(seen) => onRemove(seen.was)}>Remove this command</Act>;
}

const rows = ({ command, opens, note }: HowToTry): [string, ReactNode][] => [
  ["Command", <code><Inert text={joinCommand(command)} /></code>], ["Opens", <code><Inert text={opens} /></code>], ["Beside it", note ? <Inert text={note} /> : "Nothing"],
];

/** A worker that built the page knows how it is served. It counts only once the owner takes it over. */
function Proposed({ proposed: { howToTry, taskId, title }, change, onTake }: { proposed: ProposedToTry; change: Change; onTake: (how: HowToTry) => void }) {
  const id = useId();
  const shown = useShown({ howToTry }, { howToTry: "what the worker proposes" });
  return (
    <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)] gap-2.5 rounded-lg border border-border p-4">
      <h3 id={id} className="font-semibold">A worker proposes this</h3>
      <p className="text-muted-foreground">From <a className="text-primary" href={href(["tasks", taskId])}><Inert text={title} /></a>. Each try runs this command, closed off from your files and from the internet.</p>
      <Facts rows={rows(howToTry)} />
      <Act change={change} shown={shown} look="go" about={id} onAct={(was) => onTake(was.howToTry)}>Use this</Act>
    </section>
  );
}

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
