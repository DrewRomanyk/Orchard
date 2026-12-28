import type { ReactNode, SVGProps } from "react";
import { cn } from "cn";
import type { ProjectIcon, ProjectIdentity } from "../api/types.ts";
import { Bolt, Book, Camera, Card, Chart, Compass, Flask, Folder, Globe, Heart, Home, Leaf, Mountain, Music, Rocket, Shield, Star, Terminal, Thing, Wrench } from "../components/icons.tsx";
import { Inert, OneLine } from "../text/Text.tsx";
import { drawnIn } from "./identity.ts";

// The one way to draw a project. Its icon and its color never stand without its name, and say nothing about its state.

export const ICONS: Record<ProjectIcon, { name: string; draw: (props: SVGProps<SVGSVGElement>) => ReactNode }> = {
  box: { name: "Box", draw: Thing }, rocket: { name: "Rocket", draw: Rocket }, globe: { name: "Globe", draw: Globe }, bolt: { name: "Bolt", draw: Bolt },
  shield: { name: "Shield", draw: Shield }, mountain: { name: "Mountain", draw: Mountain }, card: { name: "Card", draw: Card }, flask: { name: "Flask", draw: Flask },
  leaf: { name: "Leaf", draw: Leaf }, book: { name: "Book", draw: Book }, wrench: { name: "Wrench", draw: Wrench }, chart: { name: "Chart", draw: Chart },
  star: { name: "Star", draw: Star }, compass: { name: "Compass", draw: Compass }, terminal: { name: "Terminal", draw: Terminal }, heart: { name: "Heart", draw: Heart },
  camera: { name: "Camera", draw: Camera }, music: { name: "Music", draw: Music }, home: { name: "House", draw: Home }, folder: { name: "Folder", draw: Folder },
};

/** The icon alone, for a place that names the project in words too. A screen reader hears nothing of it. */
export function ProjectMark({ of: { icon, emoji, color }, className }: { of: Pick<ProjectIdentity, "icon" | "emoji" | "color">; className?: string }) {
  const { light, dark } = drawnIn(color);
  const Icon = ICONS[icon].draw;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" data-mark={emoji ?? icon} className={cn("size-5 shrink-0", className)}>
      <rect width="24" height="24" rx="6" fill={`light-dark(${light.tile}, ${dark.tile})`} />
      {emoji === undefined ? <Icon x="4" y="4" width="16" height="16" stroke={`light-dark(${light.sign}, ${dark.sign})`} />
        : <text x="12" y="12.5" fontSize="15" textAnchor="middle" dominantBaseline="central">{emoji}</text>}
    </svg>
  );
}

type Named = { name: string; identity: ProjectIdentity };

/** A project inside a sentence. */
export const ProjectName = ({ of }: { of: Named }) => (
  <span data-project-name=""><ProjectMark of={of.identity} className="mr-[.35em] inline-block size-[1.4em] align-[-.36em]" /><Inert text={of.name} /></span>
);

/** A project on a line of its own, whose name is cut off at its end. `two` gives a long name a second line first. */
export const ProjectLine = ({ of, className, two = false }: { of: Named; className?: string; two?: boolean }) => (
  <span data-project-name="" className={cn("flex min-w-0 items-center gap-2", className)}><ProjectMark of={of.identity} /><OneLine text={of.name} {...(two && { className: "[&_.inert]:line-clamp-2 [&_.inert]:whitespace-normal [&_.inert]:wrap-anywhere" })} /></span>
);

/** What a task is called for short, such as `RGW-14`. */
export const TaskName = ({ of: { shortName }, className }: { of: { shortName: string }; className?: string }) => (
  <span data-task-name="" className={cn("shrink-0 font-mono text-xs font-normal whitespace-nowrap text-muted-foreground", className)}>{shortName}</span>
);
