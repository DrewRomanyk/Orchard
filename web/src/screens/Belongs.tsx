import { useEffect, useId, useState, type RefObject } from "react";
import * as paths from "../api/paths.ts";
import type { Initiative, InitiativeSummary, MoveTask, Project, Task } from "../api/types.ts";
import { SearchMenu, SearchRows } from "../components/command.tsx";
import { Plus } from "../components/icons.tsx";
import { findNamed } from "../frame/find.ts";
import { Inert } from "../text/Text.tsx";
import { useDeciding } from "../ui/deciding.tsx";
import { Act, Wait } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { DoneContext, useChange, useRead, type Change } from "../ui/use.ts";
import { NewInitiativeForm } from "./InitiativeForm.tsx";

const over = ({ state }: InitiativeSummary) => state === "completing" || state === "completed";
const named = (one: InitiativeSummary | undefined) => one && { id: one.id, name: one.name };
const IT_BELONGS = "the initiative it belongs to";
const NOWHERE = "nowhere";
const NEW = "new";

const move = (change: Change, task: Task, was: string | undefined, to: string | undefined, done: () => void) =>
  void change.send<Task, MoveTask>(paths.task(task.id) + "/initiative", { ...(was !== undefined && { was }), ...(to !== undefined && { initiativeId: to }) }, {
    say: "Moved. Its work goes on as before.", shows: paths.read.task(task.id), done,
  });

/** Where the task belongs. One tap moves it, because another one brings it back and nothing of its work changes. */
export function MoveMenu({ task, open, close, button, add }: { task: Task; open: boolean; close: () => void; button: RefObject<HTMLElement | null>; add: () => void }) {
  const change = useChange("task");
  return (
    <SearchMenu open={open} onOpenChange={(is) => { if (!is) close(); }} title="Initiative of this task" button={button} align="end">
      {() => <MoveRows task={task} change={change} close={close} add={add} />}
    </SearchMenu>
  );
}

function MoveRows({ task, change, close, add }: { task: Task; change: Change; close: () => void; add: () => void }) {
  const loaded = useRead(paths.read.initiatives);
  const now = loaded.value?.find((one) => one.id === task.initiativeId);
  // The task can be newer than the list. Until its initiative has a name, nothing can be said about it.
  const its = task.initiativeId !== undefined && !now ? undefined : loaded.value?.filter((one) => one.projectId === task.projectId);
  // The rows stay as they were when this opened, so none comes under a finger. What does not go any more says so.
  const [all, keep] = useState<InitiativeSummary[]>();
  if (!all && its) keep(its.filter((one) => !over(one)));
  const field = useId();
  const [ends, end] = useState(false);
  const shown = useShown(all && { was: named(now), names: all.map(({ id, name }) => ({ id, name: loaded.value?.find((one) => one.id === id)?.name ?? name })) }, { was: IT_BELONGS, names: "the name of an initiative" });
  // Its answer can be lost. Once the task is where the owner put it, that is no news to them.
  const [sent, send] = useState<{ to: string | undefined }>();
  const there = sent !== undefined && !change.busy && sent.to === task.initiativeId;
  useEffect(() => { if (there) { end(true); close(); } }, [there]);
  const { off, says } = useDeciding(change, shown, field, ends || there);
  if (now && over(now) && !ends) {
    return <SearchRows title="Initiative" placeholder="Search the initiatives" empty="" groups={() => []} onPick={() => {}} waits={
      <p>Its initiative <a className="text-primary" href={href(["initiatives", now.id])}><Inert text={now.name} /></a> is complete. Open that again first, then this task can be moved.</p>
    } />;
  }
  const why = ({ id }: InitiativeSummary) => { const is = loaded.value?.find((one) => one.id === id); return !is ? "It is not here any more." : over(is) ? "It is complete now." : undefined; };
  return (
    <SearchRows
      title="Initiative" placeholder="Move it to which initiative?" empty={all?.length ? "No initiative fits. Try fewer words." : "This project has no open initiative yet."} off={off !== undefined}
      waits={all ? undefined : <Wait of={loaded.value ? {} : loaded} what="the initiatives">{() => null}</Wait>}
      groups={(query) => {
        const names = new Map(shown.facts?.names.map(({ id, name }) => [id, name]));
        const items = findNamed(query, all ?? []).map((one) => ({ id: one.id, label: names.get(one.id) ?? one.name, on: one.id === shown.facts?.was?.id, off: why(one) }));
        return items.length ? [{ label: "Initiatives of this project", items }] : [];
      }}
      last={[{ id: NOWHERE, label: "No initiative", on: Boolean(shown.facts) && !shown.facts?.was }, { id: NEW, label: "New initiative…", opens: true, icon: <Plus /> }]}
      onPick={({ id, on }) => {
        if (id === NEW) return add();
        if (on) return close();
        if (!shown.facts) return;
        const to = id === NOWHERE ? undefined : id;
        send({ to });
        move(change, task, shown.facts.was?.id, to, () => { end(true); close(); });
      }}
      foot={(
        <>
          <p id={field} tabIndex={-1} className="text-muted-foreground">Its work goes on as before.</p>
          {says}
        </>
      )}
    />
  );
}

/** Makes an initiative and puts this task into it. If the second did not happen, the button for it stays. */
export function IntoNew({ task, project }: { task: Task; project: Project }) {
  const now = useRead(paths.read.initiatives).value?.find((one) => one.id === task.initiativeId);
  const [made, make] = useState<Initiative>();
  const change = useChange();
  const shown = useShown(task.initiativeId !== undefined && !now ? undefined : { was: named(now) }, { was: IT_BELONGS });
  const put = (was: { id: string } | undefined, to: Initiative) => move(change, task, was?.id, to.id, () => {});
  if (!made) return <div className="grid w-full grid-cols-[minmax(0,1fr)] justify-items-start gap-4"><p>Orchard puts this task into it.</p>
    {/* Only what comes after it is the end of this. It also comes if the owner closed the panel by then, because they tapped for both. */}
    <DoneContext value={undefined}><NewInitiativeForm project={project} from={task.title} done={(one) => { make(one); if (shown.facts && !shown.changed.length) put(shown.facts.was, one); }} /></DoneContext>
  </div>;
  const link = <a className="text-primary" href={href(["initiatives", made.id])}><Inert text={made.name} /></a>;
  // The answer to the move can be lost although it happened.
  if (now?.id === made.id && !change.busy) return <p role="status">The initiative {link} is there, and this task is in it.</p>;
  return (
    <>
      <p role="status">The initiative {link} is there.</p>
      <Act change={change} shown={shown} look="go" onAct={({ was }) => put(was, made)}>Put this task into it</Act>
    </>
  );
}
