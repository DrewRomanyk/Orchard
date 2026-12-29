import type { ComponentProps } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { cn } from "cn";
import { LeavesFocus, useGoesWithPage } from "../ui/focus.ts";
import { Button } from "./button.tsx";
import { Close } from "./icons.tsx";

type Styled<T> = Omit<T, "className"> & { className?: string };

export const Dialog = (props: Omit<DialogPrimitive.Root.Props, "actionsRef">) => <DialogPrimitive.Root actionsRef={useGoesWithPage()} {...props} />;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

/** Every dialog needs a `DialogTitle`, which is its name for a screen reader. */
export function DialogContent({
  className, children, showCloseButton = true, ...props
}: Styled<DialogPrimitive.Popup.Props> & { showCloseButton?: boolean }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop
        data-slot="dialog-overlay"
        className="fixed inset-0 isolate z-50 bg-shade transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0"
      />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid grid-cols-[minmax(0,1fr)] max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-1/2 gap-4 overflow-y-auto rounded-lg border border-border bg-popover p-5 font-sans text-base wrap-anywhere text-foreground shadow-pop transition-[scale,opacity] duration-150 outline-none has-data-[slot=dialog-footer]:scroll-pb-24 has-data-[slot=dialog-footer]:pb-0 data-starting-style:scale-97 data-starting-style:opacity-0 data-ending-style:scale-97 data-ending-style:opacity-0",
          className,
        )}
        {...props}
      >
        <LeavesFocus />
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close render={<Button variant="ghost" size="icon" className="absolute top-3 right-3" aria-label="Close" />}>
            <Close />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
}

export function DialogHeader({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="dialog-header" className={cn("grid gap-1.5 pr-9", className)} {...props} />;
}

/** Holds what decides. It stays in sight however long the dialog is, so nobody has to look for it below. */
export function DialogFooter({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="dialog-footer" className={cn("sticky bottom-0 -mx-5 flex flex-wrap items-start justify-end gap-2.5 border-t border-border bg-popover px-5 py-3", className)} {...props} />;
}

export function DialogTitle({ className, ...props }: Styled<DialogPrimitive.Title.Props>) {
  return <DialogPrimitive.Title data-slot="dialog-title" className={cn("text-lg font-semibold text-balance", className)} {...props} />;
}

export function DialogDescription({ className, ...props }: Styled<DialogPrimitive.Description.Props>) {
  return <DialogPrimitive.Description data-slot="dialog-description" className={cn("text-muted-foreground", className)} {...props} />;
}
