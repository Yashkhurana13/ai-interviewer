import Link from "next/link";
import { redirect } from "next/navigation";
import { Check, CircleCheck, CircleDashed, CircleX, Clock, X } from "lucide-react";
import { requirePrincipal } from "@/server/core/principal";
import { AccessError } from "@/server/core/errors";
import { readRole } from "@/server/roles/service";
import { latestPlan } from "@/server/plans/draft.service";
import { candidatePath, candidateQuery } from "@/server/candidates/candidate.contract";
import { listCandidates } from "@/server/candidates/candidates.service";
import { Button } from "@/components/ui/button";
import { LocalTime } from "@/components/recruiter-shell";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { listScores } from "@/server/scoring/scorecard-query.service";
import { AddCandidate, NewLink, RetryEmail, WatchQueued } from "./invite";

export const metadata = { title: "Candidates · Screenly" };
export default async function CandidatesPage({ params, searchParams }: { params: Promise<{ roleId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const path = candidatePath.safeParse(await params), { invite, ...filters } = await searchParams;
  const query = candidateQuery.safeParse(filters);
  let role, plan, result, scores: Awaited<ReturnType<typeof listScores>> = new Map();
  try {
    const principal = await requirePrincipal();
    if (path.success) role = await readRole(principal, path.data.roleId);
    if (role && query.success) { [plan, result] = await Promise.all([latestPlan(role), listCandidates(role, query.data)]);
      scores = await listScores(role.organisationId, result.items.flatMap(item => item.session ? [item.session.id] : [])); }
  } catch (error) {
    if (error instanceof AccessError && error.status === 401) redirect("/sign-in");
    return <><h1>Candidates unavailable</h1><p role="alert" className="mb-4 text-muted-foreground">{error instanceof AccessError ? error.message : "We could not load the candidates. Return to Roles and try again."}</p><Link className="underline" href="/roles">Back to Roles</Link></>;
  }
  if (!role) return <><h1>Role unavailable</h1><p role="alert" className="mb-4 text-muted-foreground">You may not have access to this role.</p><Link className="underline" href="/roles">Back to Roles</Link></>;
  const base = `/roles/${role.id}/candidates`;
  const mailLabel = { queued: "Queued", sent: "Sent", failed: "Not sent" };
  const mailProblem: Record<string, string> = { rejected: "The mail service rejected this address. Check it for a typo, then add the candidate again.",
    unavailable: "The mail service could not take the email. Retry in a few minutes.", expired: "The link in this email has expired or was replaced. Create a new link for the candidate.",
    setup: "The mail service refused our settings, not this address. Check the API key and that the sender is verified there, then retry.",
    unreadable: "The saved link can't be opened, because the email key was changed. Create a new link for the candidate.",
    unconfirmed: "We never learned whether this email arrived, and it is too late to repeat it safely. Ask the candidate, or create a new link." };
  const noRetry = ["expired", "unreadable", "unconfirmed"];
  if (!query.success || !result) return <><h1>Check the filters</h1><p role="alert" className="mb-4">The candidate filters are invalid.</p><Link className="underline" href={base}>Clear filters</Link></>;
  const disabled = !plan?.approved || role.status === "closed";
  function cursor(item: Awaited<ReturnType<typeof listCandidates>>["items"][number], direction: string) { return `${base}?${new URLSearchParams({ view: query.success ? query.data.view : "all", cursorId: item.id, cursorTime: item.updatedAtUtc.toISOString(), direction })}`; }
  return <>
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4"><div className="min-w-0"><div className="mb-2 flex flex-wrap items-center gap-3"><h1 className="mb-0">{role.title}</h1><span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs"><CircleDashed size={12} aria-hidden="true" />{role.status[0].toUpperCase() + role.status.slice(1)}</span></div><p className="text-muted-foreground">{role.seniority}{role.location ? ` · ${role.location}` : ""} · {role.durationSeconds / 60} min · <Link className="underline" href={`/roles/${role.id}/plan`}>Plan {plan ? `v${plan.version} · ${plan.approved ? "Approved" : "Draft"}` : "not created"}</Link></p></div>
    </div>
    {disabled && <p role="status" className="mb-4 flex items-start gap-2 text-warning"><CircleDashed size={16} className="mt-0.5 shrink-0" aria-hidden="true" />{role.status === "closed" ? "This role is closed. Candidates cannot be added." : "Approve the latest plan before adding a candidate or creating a new link."}</p>}
    <AddCandidate roleId={role.id} disabled={disabled} focus={invite === "1"} />
    <div className="mb-3 flex flex-wrap items-baseline gap-x-3"><h2 className="mb-0 text-base font-medium">Candidates</h2></div>
    <nav aria-label="Candidate status" className="mb-4 flex flex-wrap gap-1">{[["all", "All"], ["ended", "Interview ended"], ["progress", "In progress"], ["attention", "Needs attention"]].map(([view, label]) => <Button asChild size="sm" variant="ghost" className={query.data.view === view ? "bg-muted" : "text-muted-foreground"} key={view}><Link href={`${base}?view=${view}`} aria-current={query.data.view === view ? "page" : undefined}>{label}</Link></Button>)}</nav>
    {result.items.length === 0 ? <section className="rounded-lg border border-border bg-card px-6 py-14 text-center"><h2 className="mb-2 text-base font-medium">{query.data.view === "all" ? "No candidates yet" : "No matching candidates"}</h2><p className="text-muted-foreground">{query.data.view === "all" ? disabled ? "Approve the plan, then add your first candidate." : "Add a candidate above. We email them a link to book a time, and they appear here with the email's status." : "Choose All to see every candidate."}</p>{query.data.view !== "all" && <Link className="mt-3 inline-block underline" href={base}>Clear filters</Link>}</section> : <div className="min-w-0 rounded-lg border border-border bg-card"><Table className="min-w-[1320px]"><TableHeader><TableRow>{["Candidate", "Booking email", "Interview time", "Interview plan", "Interview", "Date", "Duration", "Technical", "Projects", "Communication", "AI recommendation", "Actions"].map(name => <TableHead key={name} className={["Duration", "Technical", "Projects", "Communication"].includes(name) ? "text-right" : ""}>{name}</TableHead>)}</TableRow></TableHeader><TableBody>{result.items.map(candidate => {
      const score = candidate.session ? scores.get(candidate.session.id) : undefined;
      const invitation = candidate.invitation, mail = candidate.bookingEmail;
      const invitationStatus = invitation?.usedAtUtc ? "Opened" : invitation?.revokedAtUtc ? "Cancelled" : invitation && invitation.expiresAtUtc <= new Date() ? "Expired" : "Link created";
      const status = candidate.session?.status ?? "Not started", ended = !["Not started", "In progress"].includes(status);
      const attention = ["Expired", "Cancelled"].includes(invitationStatus) || ["Left", "Dropped", "Stopped", "Failed", "Missed"].includes(status);
      return <TableRow key={candidate.id}><TableCell className="max-w-[240px] py-1"><p className="break-words font-medium">{candidate.name}</p><p className="break-all text-xs text-muted-foreground">{candidate.email}</p>{candidate.attempts > 0 && <p className="text-xs text-muted-foreground">Attempt {candidate.attempts} of {candidate.attempts}</p>}</TableCell>
        <TableCell className="py-1">{mail ? <><span className="flex flex-wrap items-center gap-2"><span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border px-2 py-0.5 text-xs ${mail.status === "sent" ? "text-success" : mail.status === "failed" ? "text-destructive" : ""}`}>{mail.status === "sent" ? <Check size={12} aria-hidden="true" /> : mail.status === "failed" ? <X size={12} aria-hidden="true" /> : <Clock size={12} aria-hidden="true" />}{mailLabel[mail.status]}</span>
            <span className="text-xs text-muted-foreground">{mail.status === "queued" ? "Sending now" : <LocalTime value={mail.atUtc.toISOString()} />}</span>
            {mail.status === "failed" && !noRetry.includes(mail.reason ?? "") && <RetryEmail roleId={role.id} candidate={candidate} />}</span>
            {mail.status === "failed" && <span className="mt-1 block max-w-[420px] text-xs text-destructive">{mailProblem[mail.reason ?? "unavailable"]}</span>}
            {mail.status !== "failed" && invitationStatus !== "Link created" && <span className="mt-1 block text-xs text-muted-foreground">Link: {invitationStatus.toLowerCase()}</span>}</>
          : <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border px-2 py-0.5 text-xs ${attention ? "text-warning" : "text-muted-foreground"}`}><CircleDashed size={12} aria-hidden="true" />{invitationStatus}</span>}{!mail && invitationStatus === "Link created" && <span className="mt-1 block text-xs text-muted-foreground">Copied link. No email was sent with it.</span>}</TableCell>
        <TableCell className="whitespace-nowrap text-muted-foreground">{candidate.session?.scheduledStartUtc ? <LocalTime value={candidate.session.scheduledStartUtc.toISOString()} /> : invitation && !candidate.session ? "Not booked yet" : "—"}</TableCell>
        <TableCell className="whitespace-nowrap">{candidate.session ? <Link className="underline" href={`${base}/${candidate.id}/plan`} aria-label={`View plan for ${candidate.name}`}>View plan</Link> : <span className="text-muted-foreground">—</span>}</TableCell>
        <TableCell><span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs ${status === "Completed" ? "text-success" : attention ? "text-warning" : "text-muted-foreground"}`}>{status === "Completed" ? <CircleCheck size={12} aria-hidden="true" /> : ended ? <CircleX size={12} aria-hidden="true" /> : <CircleDashed size={12} aria-hidden="true" />}{ended ? <Link className="underline" href={`${base}/${candidate.id}/scorecard`} aria-label={`${status}: scorecard for ${candidate.name}`}>{status}</Link> : status}</span>{!ended && candidate.attempts > 1 && <Link className="mt-1 block whitespace-nowrap text-xs underline" href={`${base}/${candidate.id}/scorecard?attempt=${candidate.attempts - 1}`} aria-label={`Earlier scorecard for ${candidate.name}`}>Earlier scorecard</Link>}</TableCell>
        <TableCell className="text-muted-foreground">{candidate.session?.startedAtUtc ? <LocalTime value={candidate.session.startedAtUtc.toISOString()} /> : "—"}</TableCell><TableCell className="whitespace-nowrap text-right font-mono text-xs tabular-nums text-muted-foreground">{candidate.session?.startedAtUtc && candidate.session.endedAtUtc ? `${Math.max(0, Math.round((candidate.session.endedAtUtc.getTime() - candidate.session.startedAtUtc.getTime()) / 60000))} min` : "—"}</TableCell>
        {["technical", "projects", "communication"].map(area => <TableCell className="whitespace-nowrap text-right font-mono text-xs tabular-nums text-muted-foreground" key={area}>{score?.areaScores[area]?.toFixed(1) ?? "—"}</TableCell>)}<TableCell className="text-xs text-muted-foreground">{status === "Missed" ? "No transcript" : score?.result ?? "—"}</TableCell><TableCell><NewLink roleId={role.id} candidate={candidate} disabled={disabled} /></TableCell>
      </TableRow>;
    })}</TableBody></Table></div>}
    <div className="mt-4 flex flex-wrap justify-between gap-4 text-xs text-muted-foreground"><p>{result.total > 10000 ? "More than 10,000 candidates" : `${result.total} ${result.total === 1 ? "candidate" : "candidates"}`}</p><nav aria-label="Candidate pages" className="flex gap-4">{result.hasPrevious && result.items[0] && <Link className="underline" href={cursor(result.items[0], "previous")}>Previous</Link>}{result.hasNext && result.items.at(-1) && <Link className="underline" href={cursor(result.items.at(-1)!, "next")}>Next</Link>}</nav></div>
    {result.items.some(item => item.bookingEmail?.status === "queued") && <WatchQueued />}
    <p className="mt-6 text-xs text-muted-foreground">"Sent" means the mail service accepted the email. It does not prove the candidate opened it.</p>
    <p className="mt-2 text-xs text-muted-foreground">Scores appear when the scorecard is ready. Every score is based on answer content only, with transcript evidence.</p><p className="mt-2 text-xs text-muted-foreground">A new link cancels an unused link. After an interview, it starts a new attempt and keeps earlier interviews. This list shows the latest attempt.</p>
  </>;
}
