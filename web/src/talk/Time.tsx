import { useClock, useSettings } from "../ui/settings.ts";
import { usualHours } from "../ui/words.ts";

/** When something was written. The tooltip has the whole of it. */
export function Time({ at }: { at: string }) {
  const clock = useClock();
  const { hours = usualHours() } = useSettings();
  const date = new Date(at);
  const exact = Number.isNaN(date.getTime()) ? undefined
    : date.toLocaleString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: hours === 12 ? "h12" : "h23" });
  return <time dateTime={at} title={exact} className="text-sm text-muted-foreground">{clock(at)}</time>;
}
