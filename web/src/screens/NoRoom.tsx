import type { Phase, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";

/** Why nothing of the worker is made yet, in the Host's words. */
export function NoRoom({ phase, task }: { phase: Phase; task: Task }) {
  const { noRoom } = task.phases.find(({ id }) => id === phase.id) ?? {};
  return noRoom !== undefined && <p><Inert text={noRoom} /></p>;
}
