import { cn } from "cn";
import { Dots } from "../components/icons.tsx";
import { plain } from "../text/inert.ts";

/** What the shared menu of ThingMenu.tsx is about, such as "task.t1". Whatever has it opens that menu with a right click and with the keys for it. */
export const menuOf = (about: string) => ({ "data-menu": about, "aria-keyshortcuts": "Shift+F10" });

/** Opens the same menu where there is no right click. */
export const MoreAbout = ({ about, name, className }: { about: string; name: string; className?: string }) => (
  <button type="button" data-more={about} aria-haspopup="menu" aria-label={plain(`More about ${name}`)}
    className={cn("hidden cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-border/50 touch:inline-grid", className)}><Dots className="size-4" /></button>
);
