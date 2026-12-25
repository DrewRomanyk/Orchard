import { useLayoutEffect } from "react";
import * as paths from "../api/paths.ts";
import type { Project } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Quote, Wait } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { focusOn, useChange, useRead } from "../ui/use.ts";
import { accountName } from "../ui/words.ts";
import { ToLead } from "./LeadRun.tsx";
import { useAccounts } from "./Limit.tsx";
import { Above, Line } from "./Needs.tsx";
import { waiting } from "./Talk.tsx";

/** A message that the Lead gets only after a tap of the owner, as a row under "Needs you". The Host's inbox says which project has one. */
export function LeadWaits({ id, project }: { id: string; project: Project | undefined }) {
  const change = useChange();
  const talk = useRead(paths.read.leadTalk(id));
  const accounts = useAccounts().value;
  const lead = project?.lead;
  const waits = waiting(talk.value ?? []);
  const last = waits.at(-1);
  // The row goes by itself once the Lead starts, also from another window. The focus does not go with it.
  useLayoutEffect(() => () => {
    if (document.getElementById(`l-${id}`)?.closest("tr")?.contains(document.activeElement)) focusOn("title");
  }, [id]);
  return (
    <Line id={`l-${id}`} to={href(["projects", id, "lead"])} where={project?.name} name="Project Lead" state="start" {...(waits[0] && { at: waits[0].at })}
      title={project ? <>Your message to the Lead of “<Inert text={project.name} />” waits.</> : "Your message to the Lead waits."}>
      {lead && <p className="text-sm">Start the Lead with <Inert text={accountName(accounts, lead.accountId)} /> to get an answer.</p>}
      {last && <p className="line-clamp-3 text-sm text-muted-foreground">{waits.length > 1 ? `The last of ${waits.length} that wait: ` : "You wrote: "}<Quote text={last.text} /></p>}
      <Above>
        {lead ? <Wait of={talk} what="your message">{(all) => <ToLead project={id} paused={project?.paused} lead={lead} talk={all} focus="title" change={change} />}</Wait> : null}
      </Above>
    </Line>
  );
}
