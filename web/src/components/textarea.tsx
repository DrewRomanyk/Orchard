import type { ComponentProps } from "react";
import { cn } from "cn";

/** Grows with what one types, where the browser can. */
export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "field-sizing-content min-h-17 w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-base transition-colors duration-100 placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:border-dashed disabled:bg-transparent disabled:text-muted-foreground aria-invalid:border-destructive touch:text-field",
        className,
      )}
      {...props}
    />
  );
}
