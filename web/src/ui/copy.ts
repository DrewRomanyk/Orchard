import { useState } from "react";

/** What became of copying. If the browser refuses it, `select` marks the text for the owner's own keys. */
export function useCopy(select: () => void): [said: string | undefined, copy: (text: string) => Promise<void>] {
  const [said, say] = useState<string>();
  return [said, async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      say("Copied.");
    } catch {
      select();
      say("It is selected now, so you can copy it yourself.");
    }
  }];
}
