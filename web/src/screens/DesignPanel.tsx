import * as paths from "../api/paths.ts";
import type { Task } from "../api/types.ts";
import { PanelLink, PanelTitle } from "../frame/SidePanel.tsx";
import { Doc } from "../text/Text.tsx";
import { nameOf, textAt, type TextAt } from "../ui/design.ts";
import { Wait, When } from "../ui/parts.tsx";
import { WithChips } from "./Chip.tsx";
import { designPanel } from "../ui/tabs.ts";
import { useRead } from "../ui/use.ts";

/**
 * The brief or the design of a task to read beside something else. The owner decides about it and changes it on the page of the task. `of` is
 * "t12", or "t12.2" for that revision.
 */
export function DesignPanel({ at, of }: { at: TextAt; of: string }) {
  const [taskId = "", revision] = of.split(".");
  const said = useRead(paths.read.task(taskId));
  const word = said.value ? textAt(said.value, at).word : at;
  const name = word === "design" ? "Design" : "Brief";
  return (
    <>
      <PanelTitle name={name}>{name}</PanelTitle>
      <div className="mx-auto grid w-full max-w-184 grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-4 pb-14">
        <Wait of={said} what={`the ${word}`}>{(task) => <Reads task={task} at={at} wanted={Number(revision) || undefined} />}</Wait>
      </div>
    </>
  );
}

function Reads({ task, at, wanted }: { task: Task; at: TextAt; wanted: number | undefined }) {
  const { newest, yes } = textAt(task, at);
  const shown = wanted ?? newest?.number;
  const older = useRead(shown === undefined || shown === newest?.number ? undefined : paths.read.revision(task.id, shown));
  if (!newest || shown === undefined) return <p className="text-muted-foreground">Nobody wrote a design yet.</p>;
  const text = shown === newest.number ? newest.text : older.value?.text;
  const done = at === "brief" ? "accepted" : "approved";
  // The other one that the owner may look for: the newest, or else the one that work goes by.
  const other = shown !== newest.number ? newest.number : yes && yes.revision !== shown ? yes.revision : undefined;
  const named = (revision: number) => nameOf(task, revision);
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {yes?.revision === shown ? <><b className="font-semibold text-done">{at === "brief" ? "Accepted" : "Approved"} {named(shown)}</b> by you, <When at={yes.at} /></> : <b className="font-semibold">{named(shown)}, {shown === newest.number ? `not ${done} yet` : "an older revision"}</b>}
        {other !== undefined && <>. <PanelLink panel={designPanel(task, at, other === newest.number ? undefined : other)} className="text-primary">Read {named(other)}, {other === newest.number ? "the newest" : `which you ${done}`}</PanelLink></>}
      </p>
      {text === undefined ? <Wait of={older} what={named(shown)}>{() => null}</Wait> : <div className="text-[.9375rem]/[1.6] [&_*]:max-w-none"><WithChips><Doc text={text} top={2} /></WithChips></div>}
    </>
  );
}
