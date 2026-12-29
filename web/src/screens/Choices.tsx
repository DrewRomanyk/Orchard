import { cn } from "cn";
import type { Project } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { ChevronDown, Plus } from "../components/icons.tsx";
import { plain } from "../text/inert.ts";
import { OneLine } from "../text/Text.tsx";
import { NEW } from "../ui/route.ts";
import { ProjectLine } from "../ui/project.tsx";

/** One thing a list can be narrowed to. */
export interface Option<T extends string> {
  value: T;
  /** As the Host gave it. */
  name: string;
  /** The one that it belongs to. */
  project?: Project;
  /** What tells it from another one of the same name. */
  detail?: string;
}

/**
 * Narrows a list to one of several things, or to none. The browser's own list cannot show a `detail`. Base UI's
 * select can, but it leaves a hidden field with a style of its own on the page, and no page here has one.
 */
export function Choice<T extends string>({ label, all, options, value, onChange }: {
  label: string;
  /** What is chosen while nothing is. The button has only its label then. */
  all: string;
  options: Option<T>[];
  value: T | undefined;
  onChange: (value: T | undefined) => void;
}) {
  const now = options.find((one) => one.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={`${label}: ${plain([now?.name ?? all, ...(now?.project ? [now.project.name] : []), ...(now?.detail ? [now.detail] : [])].join(", "))}`} render={<Button variant="ghost" className="max-w-full min-w-0 shrink text-muted-foreground sm:max-w-64" />}>
        <Shown name={now?.name ?? label} /><ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-w-[min(24rem,calc(100vw-1rem))]">
        <DropdownMenuRadioGroup value={value ?? null} onValueChange={(next: T | null) => onChange(next ?? undefined)}>
          <DropdownMenuRadioItem value={null}>{all}</DropdownMenuRadioItem>
          {options.map((one) => <DropdownMenuRadioItem key={one.value} value={one.value}><Shown {...one} /></DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One of a few, where one always counts. It has the look of a field, so it stands in a form. */
export function OneOf<T extends string>({ id, describedBy, label, options, value, onChange, align, className }: {
  id?: string;
  describedBy?: string | undefined;
  label: string;
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
  align?: "start" | "end";
  className?: string;
}) {
  const name = options.find((one) => one.value === value)?.name ?? value;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger id={id} aria-describedby={describedBy} aria-label={`${label}: ${plain(name)}`} render={<Button variant="outline" className={cn("w-full min-w-0 shrink justify-between font-normal text-foreground touch:min-h-touch", className)} />}><OneLine text={name} /><ChevronDown /></DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="max-w-[min(24rem,calc(100vw-1rem))]">
        <DropdownMenuRadioGroup value={value} onValueChange={(next: T) => onChange(next)}>
          {options.map((one) => <DropdownMenuRadioItem key={one.value} value={one.value}><Shown name={one.name} /></DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const Shown = ({ name, project, detail }: { name: string; project?: Project; detail?: string }) => (
  <span className="grid min-w-0 grid-cols-[minmax(0,1fr)]"><OneLine text={name} />{project && <> <ProjectLine of={project} className="text-sm text-muted-foreground" /></>}{detail && <> <OneLine text={detail} className="text-sm text-muted-foreground" /></>}</span>
);

/** Chooses one project of several, or a new one. Without `value` nothing is chosen yet. */
export function ProjectChoice({ id, describedBy, projects, value, disabled = false, onChange, onNew, className }: { id?: string; describedBy?: string | undefined; projects: Project[]; value: Project | typeof NEW | undefined; disabled?: boolean; onChange: (id: string) => void; /** It is made only by the tap that sends the owner's words there. */ onNew: () => void; className?: string }) {
  const none = value === NEW ? "New project" : "Choose a project";
  const known = value === NEW ? undefined : value;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger id={id} aria-describedby={describedBy} disabled={disabled} aria-label={`Project: ${known ? plain(known.name) : none}`} render={<Button variant="ghost" className={cn("max-w-full min-w-0 shrink text-muted-foreground", className)} />}>
        {known ? <ProjectLine of={known} /> : none}<ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-w-[min(24rem,calc(100vw-1rem))]">
        <DropdownMenuRadioGroup value={known?.id ?? null} onValueChange={(next: string | null) => { if (next !== null) onChange(next); }}>
          {projects.map((one) => <DropdownMenuRadioItem key={one.id} value={one.id}><ProjectLine of={one} /></DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
        <DropdownMenuItem onClick={onNew}><Plus />New project…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Chooses one initiative of a project, or none, or begins a new one. */
export function InitiativeChoice({ id, describedBy, initiatives, value, adding = false, disabled = false, onChange, onNew, className }: {
  id: string; describedBy?: string | undefined; initiatives: { id: string; name: string }[]; value: string | undefined;
  /** The new one is being made right now. */
  adding?: boolean; disabled?: boolean; onChange: (id: string | undefined) => void; onNew: () => void; className?: string;
}) {
  const now = adding ? "New initiative" : initiatives.find((one) => one.id === value)?.name ?? "No initiative";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger id={id} aria-describedby={describedBy} disabled={disabled} aria-label={`Initiative: ${plain(now)}`} render={<Button variant="ghost" className={cn("max-w-full min-w-0 shrink text-muted-foreground", className)} />}>
        <OneLine text={now} /><ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-w-[min(24rem,calc(100vw-1rem))]">
        <DropdownMenuRadioGroup value={adding ? "+" : value ?? null} onValueChange={(next: string | null) => onChange(next ?? undefined)}>
          <DropdownMenuRadioItem value={null}>No initiative</DropdownMenuRadioItem>
          {initiatives.map((one) => <DropdownMenuRadioItem key={one.id} value={one.id}><OneLine text={one.name} /></DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
        <DropdownMenuItem onClick={onNew}><Plus />New initiative…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
