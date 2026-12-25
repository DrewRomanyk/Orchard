import type { ComponentProps } from "react";
import { cn } from "cn";

/** One line of text. */
export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      type="text"
      data-slot="input"
      className={cn(
        "min-h-touch w-full rounded-md border border-input bg-background px-3 py-2 text-base transition-colors duration-100 placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:border-dashed disabled:bg-transparent disabled:text-muted-foreground aria-invalid:border-destructive touch:text-field",
        className,
      )}
      {...props}
    />
  );
}
