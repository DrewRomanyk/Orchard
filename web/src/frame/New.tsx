import { useRef } from "react";
import { Button } from "../components/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLink, DropdownMenuShortcut, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { Plus } from "../components/icons.tsx";
import { landed } from "../ui/focus.ts";
import { href, promptAt } from "../ui/route.ts";
import { NEW_TASK_KEYS } from "./Search.tsx";

/** Everything new begins here. `target` is the project that a task goes to, or a new one, once that is known. */
export function New({ target, look = "outline", side = "bottom" }: { target: string | undefined; look?: "outline" | "ghost"; side?: "bottom" | "right" }) {
  const picked = useRef(false);
  const pick = () => { picked.current = true; };
  return (
    <DropdownMenu onOpenChange={(open) => { if (open) picked.current = false; }}>
      <DropdownMenuTrigger render={<Button variant={look} size="icon" className={look === "outline" ? "size-8.5 border-border text-primary" : ""} aria-label="New" title="New" />}><Plus /></DropdownMenuTrigger>
      <DropdownMenuContent align={side === "right" ? "start" : "end"} side={side} finalFocus={() => (picked.current ? landed() ?? true : true)}>
        {target !== undefined && <DropdownMenuLink href={promptAt(target)} aria-keyshortcuts="Alt+N" onClick={pick}>Task<DropdownMenuShortcut aria-hidden="true">{NEW_TASK_KEYS}</DropdownMenuShortcut></DropdownMenuLink>}
        <DropdownMenuLink href={href(["threads", "new"])} onClick={pick}>Thread</DropdownMenuLink>
        <DropdownMenuLink href={href(["projects", "new"])} onClick={pick}>Project</DropdownMenuLink>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
