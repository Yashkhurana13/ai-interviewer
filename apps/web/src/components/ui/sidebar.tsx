"use client";
import * as React from "react";
import { PanelLeft } from "lucide-react";
import { cn } from "@/server/core/classes";
import { useIsMobile } from "@/hooks/use-mobile";
import { Sheet, SheetTrigger, SheetContent, SheetTitle, SheetDescription } from "./sheet";
import { Button } from "./button";

// shadcn/ui Sidebar, retaining its provider, icon collapse and mobile Sheet.
const Context = React.createContext({ open: true, mobile: false, toggle: () => {} });
export function SidebarProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState(true);
  const [openMobile, setOpenMobile] = React.useState(false);
  const mobile = useIsMobile();
  React.useEffect(() => { setOpen(localStorage.getItem("sidebar-open") !== "false"); }, []);
  function toggle() {
    if (mobile) setOpenMobile(value => !value);
    else setOpen(value => { localStorage.setItem("sidebar-open", String(!value)); return !value; });
  }
  React.useEffect(() => {
    function key(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b") { event.preventDefault(); toggle(); }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return <Context.Provider value={{ open, mobile, toggle }}><div className="flex min-h-svh">
    <Sheet open={openMobile} onOpenChange={setOpenMobile}>
      {children}
    </Sheet></div></Context.Provider>;
}
export function useSidebar() { return React.useContext(Context); }
export function Sidebar({ children, collapsible }: { children: React.ReactNode; collapsible: "icon" }) {
  const { mobile, open } = useSidebar();
  if (mobile) return <SheetContent><SheetTitle className="sr-only">Navigation</SheetTitle><SheetDescription className="sr-only">Recruiter navigation</SheetDescription>{children}</SheetContent>;
  return <aside data-collapsible={collapsible} data-collapsed={!open} className={cn("group/sidebar sticky top-0 hidden h-svh shrink-0 flex-col border-r border-border bg-card p-3 md:flex", open ? "w-[220px]" : "w-16")} aria-label="Recruiter navigation">{children}</aside>;
}
export function SidebarTrigger() {
  const { open, mobile, toggle } = useSidebar();
  const button = <Button variant="ghost" size="icon-sm" onClick={mobile ? undefined : toggle} aria-label={mobile ? "Open navigation" : open ? "Collapse sidebar" : "Expand sidebar"}><PanelLeft aria-hidden="true" /></Button>;
  return mobile ? <SheetTrigger asChild>{button}</SheetTrigger> : button;
}
export function SidebarInset({ children }: { children: React.ReactNode }) { return <div className="min-w-0 flex-1">{children}</div>; }
