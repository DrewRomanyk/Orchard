import { useLayoutEffect } from "react";
import * as paths from "../api/paths.ts";
import type { Project } from "../api/types.ts";
import { isWaiting } from "../talk/steps.ts";
import { Inert } from "../text/Text.tsx";
import { Quote, Wait } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { focusOn, useRead } from "../ui/use.ts";
import { accountName, howItEnded, isOver } from "../ui/words.ts";
import { StartLead } from "./LeadRun.tsx";
import { useAccounts } from "./Limit.tsx";
import { Above, Line } from "./Needs.tsx";

/** A message that the Lead gets only after a tap of the owner, as a row under "Needs you". The Host's inbox says which project has one. */
export function LeadWaits({ id, project }: { id: string; project: Project | undefined }) {
  const talk = useRead(paths.read.leadTalk(id));
  const accounts = useAccounts().value;
  const lead = project?.lead;
  const waits = (talk.value ?? []).filter(isWaiting);
  const last = waits.at(-1);
  // The row goes by itself once the Lead starts, also from another window. The focus does not go with it.
  useLayoutEffect(() => () => {
    if (document.getElementById(`l-${id}`)?.closest("tr")?.contains(document.activeElement)) focusOn("title");
  }, [id]);
  return (
    <Line id={`l-${id}`} to={href(["projects", id, "lead"])} where={project?.name} name="Project Lead" state="start" {...(waits[0] && { at: waits[0].at })}
      title={project ? <>Your message to the Lead of “<Inert text={project.name} />” waits.</> : "Your message to the Lead waits."}>
      {lead && <p className="text-sm">Start the Lead with <Inert text={accountName(accounts, lead.accountId)} /> to get an answer.</p>}
      {lead?.run && isOver(lead.run) && lead.run.ending !== "finished" && <p className="text-sm">Its last run {howItEnded(lead.run)}.{lead.run.detail && <> <Inert text={lead.run.detail} /></>}</p>}
      {last && <p className="line-clamp-3 text-sm text-muted-foreground">{waits.length > 1 ? `The last of ${waits.length} that wait: ` : "You wrote: "}<Quote text={last.text} /></p>}
      <Above>
        {lead ? <Wait of={talk} what="your message">{(all) => <StartLead project={id} paused={project?.paused} lead={lead} talk={all} focus="title" />}</Wait> : null}
      </Above>
    </Line>
  );
}
