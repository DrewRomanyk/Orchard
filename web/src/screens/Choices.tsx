import type { Project } from "../api/types.ts";
import { plain } from "../text/inert.ts";

/** Which project a list is about. It is the browser's own list, which phones show well. */
export function ProjectChoice({ projects, value, onChange }: { projects: Project[]; value: string | undefined; onChange: (id: string | undefined) => void }) {
  if (projects.length < 2) return null;
  return (
    <select aria-label="Project" value={value ?? ""} onChange={(event) => onChange(event.target.value || undefined)}
      className="min-h-8.5 w-auto max-w-full min-w-0 cursor-pointer rounded-md border border-input bg-background px-2.5 py-1 font-sans text-base font-semibold text-foreground sm:max-w-64 touch:min-h-11">
      <option value="">Every project</option>
      {projects.map((project) => <option key={project.id} value={project.id}>{plain(project.name)}</option>)}
    </select>
  );
}

/** A word from the address, if it is one that `options` knows. */
export const chosen = <T extends string>(options: Record<T, unknown>, word: string | null, otherwise: T): T =>
  word !== null && Object.hasOwn(options, word) ? word as T : otherwise;
