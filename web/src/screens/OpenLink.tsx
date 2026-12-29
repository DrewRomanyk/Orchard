import { useState, type ComponentProps } from "react";
import { buttonVariants } from "../components/button.tsx";
import { DialogFooter, DialogHeader } from "../components/dialog.tsx";
import { Question, QuestionText, QuestionTitle } from "../components/question.tsx";
import { cn } from "cn";
import { Inert } from "../text/Text.tsx";

/** Every address outside is a stranger's. The owner reads the whole of it and opens it themselves. */
export function OpenLink({ url, close, instead }: { url: string | undefined; close: () => void; instead?: () => HTMLElement | null }) {
  return (
    <Question open={url !== undefined} close={close} {...(instead && { instead })} className="w-112">
      <DialogHeader>
        <QuestionTitle>Open this outside of Orchard?</QuestionTitle>
        <QuestionText render={<p />}>It opens in a new tab.</QuestionText>
      </DialogHeader>
      <p className="rounded-md bg-muted px-3 py-2.5 font-mono text-sm wrap-anywhere"><Inert text={url ?? ""} /></p>
      {url !== undefined && /^https?:\/\//.test(url) && <DialogFooter><a href={url} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants(), "no-underline")} onClick={() => setTimeout(close)}>Open</a></DialogFooter>}
    </Question>
  );
}

/** A link that asks first, whichever button of the mouse takes it. What it asks about stays the address that was there at the tap. */
export function LinkOutside({ url, ...props }: { url: string } & Omit<ComponentProps<"a">, "href" | "target" | "rel" | "onClick" | "onAuxClick">) {
  const [asked, ask] = useState<string>();
  return (
    <>
      <a {...props} href={url} target="_blank" rel="noopener noreferrer" aria-haspopup="dialog"
        onClick={(event) => { event.preventDefault(); ask(url); }} onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); ask(url); } }} />
      <OpenLink url={asked} close={() => ask(undefined)} />
    </>
  );
}
