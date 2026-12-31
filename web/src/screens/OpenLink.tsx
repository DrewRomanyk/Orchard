import { type ComponentProps } from "react";
import { buttonVariants } from "../components/button.tsx";
import { DialogFooter, DialogHeader } from "../components/dialog.tsx";
import { Outside } from "../components/icons.tsx";
import { Question, QuestionText, QuestionTitle } from "../components/question.tsx";
import { cn } from "cn";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { openableAddress } from "../ui/chips.ts";

/** An isolated frame cannot choose a destination on behalf of the owner. */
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

export function OpenOutside({ address, about, className }: { address: string; about?: string | undefined; className?: string }) {
  const label = about ? `Open ${plain(about)} outside` : "Open outside";
  return (
    <LinkOutside url={address} aria-label={label} title={label} className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "shrink-0 gap-1 px-2 text-muted-foreground no-underline hover:text-foreground touch:min-h-touch", className)}>
      Open<Outside className="size-3.5" />
    </LinkOutside>
  );
}

export function Address({ url }: { url: string | undefined }) {
  return openableAddress(url) && <span className="min-w-0 text-sm text-muted-foreground wrap-anywhere"><Inert text={url!} /></span>;
}

export function LinkOutside({ url, ...props }: { url: string } & Omit<ComponentProps<"a">, "href" | "target" | "rel" | "onClick" | "onAuxClick">) {
  const safe = openableAddress(url);
  return safe ? <a {...props} href={safe} target="_blank" rel="noopener noreferrer" /> : <span>{props.children}</span>;
}
