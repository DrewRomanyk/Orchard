import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { Preparing, Project } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Summary, ToCopy, Wait } from "../ui/parts.tsx";
import { useRead } from "../ui/use.ts";
import { count, joinCommand } from "../ui/words.ts";

/** How the owner prepares what the checks of a project download. Orchard shows the commands and runs none of them. */
export function Downloads({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const found = useRead(open ? paths.read.downloads(project.id) : undefined);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <Summary>If a check wants to download something</Summary>
      {open && <div className="grid grid-cols-[minmax(0,1fr)] gap-3 pb-1 pl-5.5">
        <p>Checks have no network, so prepare their downloads once, and again when a lock file changes.</p>
        <Wait of={found} what="lock files">
          {({ preparing, more }) => preparing.length === 0
            ? <p>Orchard found no lock file that it knows on <code><Inert text={project.base} /></code>.</p>
            : (
              <>
                <p>Run this in a terminal. It uses the network, and it can run code of this project outside of Orchard’s closed room.</p>
                <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-4">
                  {preparing.map((one) => <li key={`${one.file} ${one.tool}`}><One one={one} /></li>)}
                </ul>
                {more > 0 && <p>This project has {count(more, "more lock file")}. Do the same for {more === 1 ? "it" : "them"} where a check needs {more === 1 ? "it" : "them"}.</p>}
              </>
            )}
        </Wait>
        <p>
          Anything else belongs in {project.prepared === undefined
            ? <>the folder <code>prepared/<Inert text={project.id} /></code> of Orchard’s data folder</> : "this folder"}.
          How that works is in <code>docs/prepare-downloads.md</code> of Orchard.
        </p>
        {project.prepared !== undefined && <ToCopy text={project.prepared} what="the path" />}
      </div>}
    </details>
  );
}

const One = ({ one: { file, tool, command, check } }: { one: Preparing }) => (
  <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
    <p><b className="font-semibold"><Inert text={tool} /></b>, for <code><Inert text={file} /></code></p>
    <ToCopy text={command} what={`the command for ${file}`} />
    <p className="text-sm text-muted-foreground">A check that finds these downloads, as an example: <code><Inert text={joinCommand(check)} /></code></p>
  </div>
);
