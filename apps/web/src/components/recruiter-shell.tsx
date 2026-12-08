"use client";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { leaveSession } from "@/app/sign-in/controls";
import { BriefcaseBusiness, Search, Mic, LogOut, AlertCircle } from "lucide-react";
import { SidebarProvider, Sidebar, SidebarInset, SidebarTrigger, SidebarHeader, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarGroupContent, SidebarMenu, SidebarMenuItem, SidebarMenuButton, SidebarRail, useSidebar } from "./ui/sidebar";
import { Button } from "./ui/button";
import { Select } from "./ui/select";
import { Dialog, DialogTrigger, DialogContent, DialogTitle, DialogDescription } from "./ui/dialog";
import { Command, CommandInput, CommandList, CommandItem } from "./ui/command";

export function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update(); window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  return online;
}
export function LocalTime({ value }: { value: string }) {
  const [label, setLabel] = useState(value.slice(0, 10));
  useEffect(() => {
    const parts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(value));
    const part = (name: string) => parts.find(item => item.type === name)?.value;
    setLabel(`${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`);
  }, [value]);
  return <time dateTime={value} className="whitespace-nowrap font-mono text-xs tabular-nums">{label}</time>;
}
function Navigation({ organisation, email }: { organisation: string; email: string }) {
  const { isMobile, setOpenMobile } = useSidebar();
  function closeMobile() { if (isMobile) setOpenMobile(false); }
  return <>
    <SidebarHeader className="mb-6 p-3">
      <Link href="/roles" onClick={closeMobile} className="flex min-h-9 items-center gap-2 rounded-md" aria-label="AI Interviewer · Roles"><span className="grid size-8 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground"><Mic size={16} aria-hidden="true" /></span><span className="truncate font-medium group-data-[collapsible=icon]:hidden">AI Interviewer</span></Link>
    </SidebarHeader>
    <SidebarContent><SidebarGroup className="px-3"><SidebarGroupLabel>Hiring</SidebarGroupLabel><SidebarGroupContent>
      <nav aria-label="Hiring"><SidebarMenu><SidebarMenuItem><SidebarMenuButton asChild isActive tooltip="Roles"><Link href="/roles" onClick={closeMobile} aria-current="page" aria-label="Roles"><BriefcaseBusiness aria-hidden="true" /><span>Roles</span></Link></SidebarMenuButton></SidebarMenuItem></SidebarMenu></nav>
    </SidebarGroupContent></SidebarGroup></SidebarContent>
    <SidebarFooter className="m-3 border-t border-border px-2 pt-4 text-xs group-data-[collapsible=icon]:hidden"><p className="break-words font-medium">{organisation}</p><p className="break-all text-muted-foreground">{email}</p></SidebarFooter>
    <SidebarRail />
  </>;
}
export function RecruiterShell({ children, organisation, email, defaultOpen }: { children: ReactNode; organisation: string; email: string; defaultOpen: boolean }) {
  const pathname = usePathname(), router = useRouter();
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false), [search, setSearch] = useState(false), [query, setQuery] = useState("");
  const [leaving, setLeaving] = useState(false), [error, setError] = useState("");
  const online = useOnline();
  useEffect(() => { setMounted(true); }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setSearch(value => !value); } };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  }, []);
  async function leave() { setLeaving(true); try { await leaveSession(); } catch { setError("We could not sign you out. Try again."); setLeaving(false); } }
  function go(path: string) { setSearch(false); router.push(path); }
  return <SidebarProvider defaultOpen={defaultOpen}><Sidebar collapsible="icon"><Navigation organisation={organisation} email={email} /></Sidebar><SidebarInset id="main-content">
    <header className="flex h-14 items-center gap-2 border-b border-border px-4">
      <SidebarTrigger /><nav aria-label="Breadcrumb" className="mr-auto min-w-0 text-sm"><Link href="/roles">Roles</Link>{pathname === "/roles/new" && <span className="hidden text-muted-foreground sm:inline"> / New role</span>}</nav>
    <Dialog open={search} onOpenChange={setSearch}><DialogTrigger asChild><Button size="sm" variant="secondary" disabled={!mounted} aria-label="Search roles (Ctrl K)"><Search aria-hidden="true" /><span className="hidden md:inline">Search roles</span><kbd className="hidden font-mono text-xs text-muted-foreground md:inline">Ctrl K</kbd></Button></DialogTrigger><DialogContent><DialogTitle className="font-medium">Search roles</DialogTitle><DialogDescription className="sr-only">Find roles by title or create a role.</DialogDescription>
      <Command shouldFilter={false}><CommandInput aria-label="Role title" placeholder="Search by role title…" value={query} onValueChange={setQuery} /><CommandList><CommandItem onSelect={() => go(`/roles?q=${encodeURIComponent(query)}`)}>Find {query ? `“${query}”` : "all roles"}</CommandItem><CommandItem onSelect={() => go("/roles/new")}>New role</CommandItem></CommandList></Command>
    </DialogContent></Dialog>
      <Select disabled={!mounted} aria-label="Theme" value={mounted ? theme : "system"} onChange={event => setTheme(event.target.value)} className="max-w-24"><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></Select>
      <Button size="sm" variant="ghost" onClick={leave} disabled={!mounted || leaving || !online} aria-label="Sign out"><LogOut aria-hidden="true" /><span className="hidden sm:inline">{leaving ? "Signing out…" : "Sign out"}</span></Button>
    </header>
    {(!online || error) && <p role="alert" className="flex items-center gap-2 border-b border-border bg-muted px-6 py-3"><AlertCircle size={16} aria-hidden="true" />{!online ? "You are offline. Reconnect to load or save roles." : error}</p>}
    <div className="recruiter-content">{children}</div>

  </SidebarInset></SidebarProvider>;
}
