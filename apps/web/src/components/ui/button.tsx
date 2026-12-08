import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/server/core/classes";

// shadcn/ui Button, adapted to the approved theme and 44px sign-in target.
const buttonVariants = cva("button inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0", {
  variants: { variant: { default: "bg-primary text-primary-foreground hover:opacity-90", ghost: "hover:bg-muted text-foreground", secondary: "border border-border bg-card text-foreground hover:bg-muted" },
    size: { default: "h-11 px-4 py-2", icon: "size-11", sm: "h-9 px-3", "icon-sm": "size-9" } }, defaultVariants: { variant: "default", size: "default" },
});
export function Button({ className, variant, size, asChild = false, ...props }: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Component = asChild ? Slot : "button";
  return <Component data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}
