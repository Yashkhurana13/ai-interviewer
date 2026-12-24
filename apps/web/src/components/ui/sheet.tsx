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
export function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="sheet-header" className={cn("flex flex-col gap-2 p-4", className)} {...props} />;
}
export function SheetContent({ className, children, side = "left", closeLabel = "Close navigation", ...props }: React.ComponentProps<typeof SheetPrimitive.Content> & { side?: "left" | "right"; closeLabel?: string }) {
  return <SheetPrimitive.Portal><SheetPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50" />
    <SheetPrimitive.Content className={cn("fixed inset-y-0 z-50 flex w-[min(280px,90vw)] max-w-[90vw] flex-col border-border bg-card p-4 shadow-lg", side === "left" ? "left-0 border-r" : "right-0 border-l", className)} {...props}>
      {children}<SheetPrimitive.Close disabled={props["aria-busy"] === true} className="button absolute right-2 top-2 grid size-9 place-items-center rounded-md hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"><X size={16} /><span className="sr-only">{closeLabel}</span></SheetPrimitive.Close>
    </SheetPrimitive.Content></SheetPrimitive.Portal>;
}
