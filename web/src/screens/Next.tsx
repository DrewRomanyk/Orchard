import type { Phase, Task } from "../api/types.ts";
import { isFinished } from "../ui/words.ts";

/** The next step is to start a worker or to go on with another one. */
export const begins = (phase: Phase) => ["ready", "stopped", "continue"].includes(phase.status);

/** What is still to do first. */
export const nextOf = (task: Task) => (task.stage === "dropped" ? undefined : task.phaseDetails.find((p) => !isFinished(p)));
