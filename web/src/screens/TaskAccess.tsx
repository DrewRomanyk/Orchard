import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { AccessResult, AllowEarlier, Artifact, ArtifactLink, EarlierPublication, SetTaskAccess } from "../api/types.ts";
import { cardVariants } from "../components/card.tsx";
import { Inert } from "../text/Text.tsx";
import { Act } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { artifactPanel } from "../ui/tabs.ts";
import { useChange } from "../ui/use.ts";

const words = { comment: "Comment", change: "Change" };

export function Permission({ artifact, link, action }: { artifact: Artifact; link: ArtifactLink; action: keyof typeof words }) {
  const save = useChange();
  const on = link.access?.[action];
  const shown = useShown(link.access && on !== undefined ? { id: link.id, number: link.number, shown: link.access.shown, action, allow: !on } : undefined,
    { id: "the link", number: "this permission", shown: "the task or its rules", action: "this action", allow: "this permission" });
  if (on === undefined) return null;
  return (
    <Act change={save} shown={shown} checked={on} size="sm" onAct={({ id, ...body }) => void save.send<Artifact, SetTaskAccess>(`${paths.link(id)}/access`, body, {
      shows: paths.read.artifact(artifact.id),
      say: body.allow ? `${words[body.action]} is on for this task` : `${words[body.action]} is off for this task`,
    })}>
      {words[action]} <span aria-hidden="true">{on ? "On" : "Off"}</span>
    </Act>
  );
}

export function TaskPermissions({ artifact, link }: { artifact: Artifact; link: ArtifactLink }) {
  return (
    <section aria-label="Access for this task" className="flex flex-wrap items-center gap-2">
      <h3 className="text-sm font-semibold">Agents and rules for this task</h3>
      <Permission artifact={artifact} link={link} action="comment" />
      <Permission artifact={artifact} link={link} action="change" />
    </section>
  );
}

export function PublishedBefore({ links }: { links: EarlierPublication[] }) {
  const save = useChange();
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const choices = links.map((link) => ({ ...link, allow: !leftOut.includes(link.linkId) }));
  const shown = useShown({ links, choices }, { links: "the pull requests or their rules", choices: () => undefined });
  return (
    <section aria-labelledby="before-update" className={cardVariants({ tone: "needs" })}>
      <h3 id="before-update" className="font-semibold">Published for these tasks before the update</h3>
      {choices.map(({ linkId, taskId, artifactId, task, title, comment, change, allow }) => (
        <div className="flex flex-wrap items-center gap-x-3" key={linkId}>
          <label className="flex min-h-9 min-w-0 items-center gap-2 touch:min-h-touch">
            <input type="checkbox" checked={allow} disabled={save.busy} onChange={() => setLeftOut((all) => allow ? [...all, linkId] : all.filter((id) => id !== linkId))} />
            <Inert text={task} />
          </label>
          <a href={href(["tasks", taskId], { panel: artifactPanel(taskId, artifactId) })}><Inert text={title} /></a>
          <span className="text-sm text-muted-foreground">{[comment && words.comment, change && words.change].filter(Boolean).join(", ")}</span>
        </div>
      ))}
      <Act change={save} shown={shown} look="go" off={!choices.some((one) => one.allow) && "Choose a pull request first."} onAct={(was) => {
        const picked = was.choices.map(({ linkId, shown, allow }) => ({ linkId, shown, allow }));
        void save.send<AccessResult, AllowEarlier>(paths.earlier, { links: picked }, {
          say: ({ skipped }) => skipped.length === 0 ? "The rules can continue for your selection" : `Changed or closed, left out: ${was.links.filter(({ linkId }) => skipped.includes(linkId)).map(({ title }) => title).join(", ")}`,
        });
      }}>Let these rules continue</Act>
    </section>
  );
}
