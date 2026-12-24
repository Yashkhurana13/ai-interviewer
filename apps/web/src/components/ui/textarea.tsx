import * as React from "react";
import { cn } from "@/server/core/classes";
// shadcn/ui Textarea.
export function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return <textarea data-slot="textarea" className={cn("min-h-28 w-full min-w-0 resize-y rounded-md border border-border bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive disabled:opacity-50", className)} {...props} />;
}
