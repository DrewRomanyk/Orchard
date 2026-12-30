import type { ComponentProps } from "react";
import type { InitiativeSummary, Project, TaskSummary, Thread } from "../api/types.ts";
import { PanelLink } from "../frame/SidePanel.tsx";
import { Inert } from "../text/Text.tsx";
import { menuOf, MoreAbout } from "../ui/more.tsx";
import { href } from "../ui/route.ts";

type Named = Pick<Project, "id" | "name" | "identity"> | Pick<TaskSummary, "id" | "title"> | Pick<InitiativeSummary, "id" | "name"> | Pick<Thread, "id" | "begins">;

/** The link covers the row. Its menu button stands above it, like the other actions on Home. */
export function RowLink({ of, panel, href: to, ...props }: ComponentProps<"a"> & { of: Named | undefined; panel?: string | null }) {
  const menu = of && ("title" in of ? { about: `task.${of.id}`, name: of.title }
    : "begins" in of ? { about: `thread.${of.id}`, name: of.begins }
    : "identity" in of ? { about: `project.${of.id}`, name: of.name }
    : { about: `initiative.${of.id}`, name: of.name });
  const link = { ...props, ...(menu && menuOf(menu.about)) };
  return (
    <>
      {panel ? <PanelLink {...link} panel={panel} /> : <a {...link} href={to} />}
      {menu && <MoreAbout key={menu.about} {...menu} className="relative z-1 size-touch shrink-0 align-middle" />}
    </>
  );
}

export const TaskLink = ({ task, className }: { task: TaskSummary; className: string }) =>
  <RowLink of={task} href={href(["tasks", task.id])} data-task={task.id} className={className}><Inert text={task.title} /></RowLink>;
