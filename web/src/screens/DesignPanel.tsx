import * as paths from "../api/paths.ts";
import type { Task } from "../api/types.ts";
import { PanelLink, PanelTitle } from "../frame/SidePanel.tsx";
import { Doc } from "../text/Text.tsx";
import { Wait, When } from "../ui/parts.tsx";
import { WithChips } from "./Chip.tsx";
import { designPanel } from "../ui/tabs.ts";
import { useRead } from "../ui/use.ts";

/** The design of a task to read beside something else. It is approved and changed on the page of the task. `of` is "t12", or "t12.2" for that revision. */
export function DesignPanel({ of }: { of: string }) {
  const [taskId = "", revision] = of.split(".");
  return (
    <>
      <PanelTitle name="Design">Design</PanelTitle>
      <div className="mx-auto grid w-full max-w-184 grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-4 pb-14">
        <Wait of={useRead(paths.read.task(taskId))} what="the design">{(task) => <Reads task={task} wanted={Number(revision) || undefined} />}</Wait>
      </div>
    </>
  );
}

function Reads({ task, wanted }: { task: Task; wanted: number | undefined }) {
  const { latest, publication } = task.design;
  const shown = wanted ?? latest.number;
  const older = useRead(shown === latest.number ? undefined : paths.read.revision(task.id, shown));
  const text = shown === latest.number ? latest.text : older.value?.text;
  // The other one that the owner may look for: the newest, or else the one that work goes by.
  const other = shown !== latest.number ? latest.number : publication && publication.revision !== shown ? publication.revision : undefined;
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {publication?.revision === shown ? <><b className="font-semibold text-done">Approved r{shown}</b> by you, <When at={publication.at} /></> : <b className="font-semibold">r{shown}, {shown === latest.number ? "not approved yet" : "an older revision"}</b>}
        {other !== undefined && <>. <PanelLink panel={designPanel(task, other === latest.number ? undefined : other)} className="text-primary">Read r{other}, {other === latest.number ? "the newest" : "which you approved"}</PanelLink></>}
      </p>
      {text === undefined ? <Wait of={older} what={`r${shown}`}>{() => null}</Wait> : <div className="text-[.9375rem]/[1.6] [&_*]:max-w-none"><WithChips><Doc text={text} top={2} /></WithChips></div>}
    </>
  );
}
