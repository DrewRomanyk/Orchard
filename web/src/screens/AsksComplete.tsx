import type { Id, InitiativeSummary, Project } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { href } from "../ui/route.ts";
import { Line } from "./Needs.tsx";

/** The initiatives in which nothing is open any more, so that the owner says whether they are complete. Those of a paused project do not ask, so the inbox says which. */
export const asking = (all: InitiativeSummary[] | undefined, asks: Id[] | undefined): InitiativeSummary[] => all?.filter(({ id }) => asks?.includes(id)) ?? [];

/** Their rows under "Needs you". They come last, because they hold up nothing. The Host does not say since when they ask. */
export function AsksComplete({ initiatives, projects }: { initiatives: InitiativeSummary[]; projects: Project[] | undefined }) {
  return initiatives.map(({ id, projectId, name, goal }) => (
    <Line key={id} id={`i-${id}`} to={href(["initiatives", id])} where={projects?.find((one) => one.id === projectId)?.name} name={name} state="complete" title="Is this initiative complete?">
      <p className="line-clamp-3 text-sm text-muted-foreground">Goal: <Inert text={goal} /></p>
    </Line>
  ));
}
