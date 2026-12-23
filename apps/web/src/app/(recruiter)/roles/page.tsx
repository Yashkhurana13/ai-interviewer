import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus, Search, CircleDashed, CircleCheck, CircleX } from "lucide-react";
import { requirePrincipal } from "@/server/core/principal";
import { AccessError } from "@/server/core/errors";
import { listRoles } from "@/server/roles/service";
import { roleQuery } from "@/server/roles/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { LocalTime } from "@/components/recruiter-shell";

export const metadata = { title: "Roles · Screenly" };
export default async function Roles({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const parsed = roleQuery.safeParse(Object.fromEntries(Object.entries(params).filter(([key]) => key !== "created")));
  let result;
  try {
    const principal = await requirePrincipal();
    if (parsed.success) result = await listRoles(principal, parsed.data);
  } catch (error) {
    if (error instanceof AccessError && error.status === 401) redirect("/sign-in");
    return <><h1>Roles unavailable</h1><p role="alert" className="mb-4 text-muted-foreground">{error instanceof AccessError ? error.message : "We could not load your roles. Try again shortly."}</p><Link className="underline" href="/roles">Try again</Link></>;
  }
  if (!parsed.success || !result) return <><h1>Check the filters</h1><p role="alert">The role filters are invalid.</p><Link className="underline" href="/roles">Clear filters</Link></>;
  const query = parsed.data;
  function address(values: Record<string, string>) { return `/roles?${new URLSearchParams({ ...(query.q ? { q: query.q } : {}), status: query.status, ...values })}`; }
  function cursor(item: Awaited<ReturnType<typeof listRoles>>["items"][number], direction: string) { return address({ cursorId: item.id, cursorTime: item.updatedAtUtc.toISOString(), direction }); }
  return <>
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4"><div><h1>Roles</h1><p className="text-muted-foreground">One plan per role. Invite candidates after the plan is approved.</p></div><Button asChild size="sm"><Link href="/roles/new"><Plus aria-hidden="true" />New role</Link></Button></div>
    {params.created === "1" && <p role="status" className="mb-4 flex items-center gap-2 text-success"><CircleCheck size={16} aria-hidden="true" />Role created.</p>}
    <div className="mb-4 flex flex-wrap items-center gap-4">
      <form action="/roles" className="flex w-full max-w-xs gap-2"><label className="sr-only" htmlFor="role-filter">Filter roles</label><div className="relative min-w-0 flex-1"><Search size={16} className="pointer-events-none absolute left-3 top-2.5 text-muted-foreground" aria-hidden="true" /><Input id="role-filter" name="q" defaultValue={query.q} maxLength={200} placeholder="Filter roles…" className="pl-9" /></div><input type="hidden" name="status" value={query.status} /><Button variant="secondary" size="sm">Filter</Button></form>
      <nav aria-label="Role status" className="flex gap-1">{["all", "open", "draft", "closed"].map(status => <Button asChild size="sm" variant="ghost" key={status} className={query.status === status ? "bg-muted" : "text-muted-foreground"}><Link href={address({ status })} aria-current={query.status === status ? "page" : undefined}>{status[0].toUpperCase() + status.slice(1)}</Link></Button>)}</nav>
    </div>
    {result.items.length === 0 ? <section className="rounded-lg border border-border bg-card px-6 py-14 text-center"><h2 className="mb-2 text-base font-medium">{query.q || query.status !== "all" ? "No matching roles" : "No roles yet"}</h2><p className="mb-4 text-muted-foreground">{query.q || query.status !== "all" ? "Try another title or clear the filters." : "Create a role from a job description to get started. Recruiters see only roles assigned to them."}</p>{(query.q || query.status !== "all") && <Link className="underline" href="/roles">Clear filters</Link>}</section> : <div className="rounded-lg border border-border bg-card">
      <Table className="min-w-[850px]"><TableHeader><TableRow>{["Role", "Status", "Plan", "Length", "Candidates", "Scorecards ready", "Updated"].map(name => <TableHead className={name === "Candidates" || name === "Scorecards ready" ? "text-right" : ""} key={name}>{name}</TableHead>)}</TableRow></TableHeader><TableBody>{result.items.map(role => <TableRow key={role.id}>
        <TableCell className="w-[280px]"><details><summary className="cursor-pointer"><span className="font-medium">{role.title}</span><span className="block text-xs text-muted-foreground">{role.seniority}{role.location ? ` · ${role.location}` : ""}</span></summary><p className="mt-3 max-w-sm whitespace-pre-wrap break-words">{role.jobDescription}</p></details></TableCell>
        <TableCell><span className={`inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs ${role.status === "draft" ? "text-warning" : role.status === "open" ? "text-success" : "text-muted-foreground"}`}>{role.status === "draft" ? <CircleDashed size={12} aria-hidden="true" /> : role.status === "open" ? <CircleCheck size={12} aria-hidden="true" /> : <CircleX size={12} aria-hidden="true" />}{role.status[0].toUpperCase() + role.status.slice(1)}</span></TableCell><TableCell><Link className="underline" href={`/roles/${role.id}/plan`} aria-label={`Interview plan for ${role.title}`}>Interview plan</Link></TableCell><TableCell className="whitespace-nowrap tabular-nums">{role.durationSeconds / 60} min</TableCell><TableCell className="text-right"><Link className="underline" href={`/roles/${role.id}/candidates`} aria-label={`Candidates for ${role.title}`}>View candidates</Link></TableCell><TableCell className="text-right text-muted-foreground">—</TableCell><TableCell className="text-muted-foreground"><LocalTime value={role.updatedAtUtc.toISOString()} /></TableCell>
      </TableRow>)}</TableBody></Table>
    </div>}
    <div className="mt-4 flex flex-wrap items-center justify-between gap-4 text-xs text-muted-foreground"><p>{result.total > 10000 ? "More than 10,000 roles" : `${result.total} ${result.total === 1 ? "role" : "roles"}`}</p><nav aria-label="Role pages" className="flex gap-4">{result.hasPrevious && result.items[0] && <Link className="underline" href={cursor(result.items[0], "previous")}>Previous</Link>}{result.hasNext && result.items.at(-1) && <Link className="underline" href={cursor(result.items.at(-1)!, "next")}>Next</Link>}</nav></div>
  </>;
}
