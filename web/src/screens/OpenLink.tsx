import { useState, type ComponentProps } from "react";
import { Button, buttonVariants } from "../components/button.tsx";
import { DialogFooter, DialogHeader } from "../components/dialog.tsx";
import { Outside } from "../components/icons.tsx";
import { Question, QuestionText, QuestionTitle } from "../components/question.tsx";
import { cn } from "cn";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { openableAddress } from "../ui/chips.ts";

/** Every address outside is a stranger's. The owner reads the whole of it and opens it themselves. */
export function OpenLink({ url, close, instead }: { url: string | undefined; close: () => void; instead?: () => HTMLElement | null }) {
  const safe = openableAddress(url);
  return (
    <Question open={url !== undefined} close={close} {...(instead && { instead })} className="w-112">
      <DialogHeader>
        <QuestionTitle>Open this outside of Orchard?</QuestionTitle>
        <QuestionText render={<p />}>{safe !== undefined ? "It opens in a new tab." : "Orchard does not open this address."}</QuestionText>
      </DialogHeader>
      <p className="rounded-md bg-muted px-3 py-2.5 font-mono text-sm wrap-anywhere"><Inert text={url ?? ""} /></p>
      {safe !== undefined && <DialogFooter><a href={safe} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants(), "no-underline")} onClick={() => setTimeout(close)}>Open</a></DialogFooter>}
    </Question>
  );
}

/** Opens an artifact's address outside Orchard, always through `OpenLink` with the exact shown address. */
export function OpenOutside({ address, about, onOpen, className }: { address: string; about?: string | undefined; onOpen: (url: string) => void; className?: string }) {
  const label = about ? `Open ${plain(about)} outside` : "Open outside";
  return (
    <Button variant="ghost" size="sm" aria-label={label} title={label} onClick={() => onOpen(address)} className={cn("shrink-0 gap-1 px-2 text-muted-foreground hover:text-foreground touch:min-h-touch", className)}>
      Open<Outside className="size-3.5" />
    </Button>
  );
}

/** A link that asks first, whichever button of the mouse takes it. What it asks about stays the address that was there at the tap. */
export function LinkOutside({ url, ...props }: { url: string } & Omit<ComponentProps<"a">, "href" | "target" | "rel" | "onClick" | "onAuxClick">) {
  const [asked, ask] = useState<string>();
  const safe = openableAddress(url);
  return (
    <>
      <a {...props} href={safe} target="_blank" rel="noopener noreferrer" aria-haspopup="dialog"
        onClick={(event) => { event.preventDefault(); ask(url); }} onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); ask(url); } }} />
      <OpenLink url={asked} close={() => ask(undefined)} />
    </>
  );
}
