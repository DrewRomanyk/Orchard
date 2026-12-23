import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

export const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-transparent font-semibold whitespace-nowrap transition-colors duration-100 select-none data-disabled:cursor-not-allowed data-disabled:border-dashed data-disabled:border-input data-disabled:bg-transparent data-disabled:text-muted-foreground touch:min-h-touch [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/88",
        outline: "border-input bg-background hover:bg-hover aria-expanded:bg-hover",
        ghost: "hover:bg-accent aria-expanded:bg-accent",
        destructive: "border-destructive bg-background text-destructive hover:bg-destructive-soft",
        link: "text-primary underline underline-offset-3 hover:decoration-2",
      },
      size: {
        default: "min-h-8.5 px-3.25 py-1 text-sm",
        sm: "min-h-7 px-2.25 py-0.5 text-xs",
        icon: "size-8 touch:min-w-touch",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

/** With `focusableWhenDisabled`, one can still reach it by keyboard and read why it is off. */
export function Button({ className, variant, size, ...props }: Omit<ButtonPrimitive.Props, "className"> & { className?: string } & VariantProps<typeof buttonVariants>) {
  return <ButtonPrimitive data-slot="button" className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
