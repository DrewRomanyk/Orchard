import { partsOf } from "./code.ts";
import type { Asked, Answer } from "./colors.ts";

const answer = (one: Answer) => (postMessage as (one: Answer) => void)(one);

addEventListener("message", ({ data: { language, lines } }: MessageEvent<Asked>) => void (async () => {
  let ready: Answer["parts"] = [];
  for await (const parts of partsOf(language, lines)) {
    ready.push(...parts);
    if (ready.length < 250) continue;
    answer({ parts: ready });
    ready = [];
  }
  answer({ parts: ready, end: "whole" });
  // A language also fails to load because the page goes. That is no error of the page, so nothing is thrown.
})().catch(() => answer({ parts: [], end: "failed" })));
