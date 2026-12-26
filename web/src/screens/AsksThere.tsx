import { cn } from "cn";
import * as paths from "../api/paths.ts";
import type { InboxItem, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Sign } from "../frame/Glyph.tsx";
import { byUrgency, type State } from "../frame/state.ts";
import { Inert } from "../text/Text.tsx";
import { updateWords } from "../ui/kinds.ts";
import { Quote } from "../ui/parts.tsx";
import { useRead } from "../ui/use.ts";
import { stateWord } from "../ui/words.ts";
import type { Opens } from "./Artifacts.tsx";

type There = InboxItem & { artifactId: string };

/** What the inbox says waits for the owner in an artifact of this task, and whether that is all the task needs from them. */
export function useAsksThere(task: Task): { there: There[]; alone: boolean } {
  const mine = useRead(paths.read.inbox).value?.items.filter((item) => item.section === "needs_you" && item.taskId === task.id) ?? [];
  const there = mine.filter((item): item is There => item.artifactId !== undefined).sort((a, b) => byUrgency(a.kind as State, b.kind as State));
  return { there, alone: there.length === mine.length };
}

/**
 * The artifact has the decision itself, and only the ways from Home and from a notification open it. So whoever comes another
 * way finds here what waits, and the button to it. It is filled while nothing else on the page is what to do next.
 */
export function AsksThere({ task, free, artifacts: { chosen, open } }: { task: Task; free: boolean; artifacts: Opens }) {
  const { there, alone } = useAsksThere(task);
  // One line for each artifact, because all that waits in one is decided at one place.
  const each = there.filter((item, i) => there.findIndex(({ artifactId }) => artifactId === item.artifactId) === i);
  return each.map((item, i) => {
    const more = there.filter(({ artifactId }) => artifactId === item.artifactId).length - 1;
    return (
      <section key={item.artifactId} aria-labelledby={`asks-${i}`} className={cn(cardVariants({ tone: "needs" }), "flex flex-wrap items-center justify-between")}>
        <div className="grid min-w-0 flex-[1_1_16rem] gap-0.5">
          <div className="text-sm"><Sign state={item.kind as State}>{stateWord[item.kind]}</Sign></div>
          <h2 id={`asks-${i}`} className="font-semibold wrap-anywhere"><Inert text={updateWords(item.title)} />{more > 0 && <span className="font-normal text-muted-foreground"> and {more} more</span>}</h2>
          <p className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground">{item.detail !== item.why && <Inert text={updateWords(item.detail)} />} {item.why && <Quote text={item.why} />}</p>
        </div>
        <Button variant={i === 0 && free && alone && chosen === undefined ? "default" : "outline"} onClick={() => open(item.artifactId)}>Read and decide</Button>
      </section>
    );
  });
}
