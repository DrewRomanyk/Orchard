import type { ReactNode } from "react";
import type { Project } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { ChevronDown } from "../components/icons.tsx";
import { plain } from "../text/inert.ts";
import { OneLine } from "../text/Text.tsx";

/** One thing a list can be narrowed to. */
export interface Option<T extends string> {
  value: T;
  /** As the Host gave it. */
  name: string;
  icon?: ReactNode;
  /** What tells it from another one of the same name. */
  detail?: string;
}

/**
 * Narrows a list to one of several things, or to none. The browser's own list cannot show an icon. Base UI's
 * select can, but it leaves a hidden field with a style of its own on the page, and no page here has one.
 */
export function Choice<T extends string>({ label, all, options, value, onChange }: {
  label: string;
  /** What it says while nothing is chosen. */
  all: string;
  options: Option<T>[];
  value: T | undefined;
  onChange: (value: T | undefined) => void;
}) {
  const now = options.find((one) => one.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={`${label}: ${plain([now?.name ?? all, ...(now?.detail ? [now.detail] : [])].join(", "))}`} render={<Button variant="outline" className="max-w-full min-w-0 gap-2 px-3 text-base sm:max-w-64" />}>
        <Shown icon={now?.icon} name={now?.name ?? all} /><ChevronDown className="text-muted-foreground" />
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

const Shown = ({ icon, name, detail }: { icon?: ReactNode; name: string; detail?: string }) => (
  <span className="flex min-w-0 items-center gap-2">
    {icon}
    <span className="grid min-w-0 grid-cols-[minmax(0,1fr)]"><OneLine text={name} />{detail && <> <OneLine text={detail} className="text-sm text-muted-foreground" /></>}</span>
  </span>
);

/** The project the address names. While the projects are on their way it counts as it is. One that does not exist is none. */
export const projectIn = (projects: Project[] | undefined, id: string | null): string | undefined =>
  projects ? projects.find((project) => project.id === id)?.id : id ?? undefined;

/** A word from the address, if it is one that `options` knows. */
export const known = <T extends string>(options: Record<T, unknown>, word: string | null): T | undefined =>
  word !== null && Object.hasOwn(options, word) ? word as T : undefined;
