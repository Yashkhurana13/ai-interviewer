import * as React from "react";
import { cn } from "@/server/core/classes";
// Not shadcn: the pinned registry has no native-select copy. These short, fixed lists
// retain native keyboard/type-ahead behavior and match the approved select control.
export function Select({ className, ...props }: React.ComponentProps<"select">) {
  return <select className={cn("h-9 min-w-0 rounded-md border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring", className)} {...props} />;
}
