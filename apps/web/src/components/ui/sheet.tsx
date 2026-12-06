"use client";
import * as React from "react";
import * as SheetPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/server/core/classes";
// shadcn/ui Sheet, with immediate keyboard navigation and no routine entry motion.
export const Sheet = SheetPrimitive.Root;
export const SheetTrigger = SheetPrimitive.Trigger;
export const SheetTitle = SheetPrimitive.Title;
export const SheetDescription = SheetPrimitive.Description;
export const SheetClose = SheetPrimitive.Close;
export function SheetContent({ className, children, ...props }: React.ComponentProps<typeof SheetPrimitive.Content>) {
  return <SheetPrimitive.Portal><SheetPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50" />
    <SheetPrimitive.Content className={cn("fixed inset-y-0 left-0 z-50 flex w-[min(280px,90vw)] flex-col border-r border-border bg-card p-4 shadow-lg", className)} {...props}>
      {children}<SheetPrimitive.Close className="button absolute right-2 top-2 grid size-9 place-items-center rounded-md hover:bg-muted"><X size={16} /><span className="sr-only">Close navigation</span></SheetPrimitive.Close>
    </SheetPrimitive.Content></SheetPrimitive.Portal>;
}
