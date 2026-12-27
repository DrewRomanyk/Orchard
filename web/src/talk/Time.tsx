import { useClock, useSettings } from "../ui/settings.ts";
import { exactly } from "../ui/words.ts";

/** When something was written. The tooltip has the whole of it. */
export function Time({ at }: { at: string }) {
  const clock = useClock();
  const { hours } = useSettings();
  return <time dateTime={at} title={exactly(at, hours)} className="text-xs text-muted-foreground">{clock(at)}</time>;
}
