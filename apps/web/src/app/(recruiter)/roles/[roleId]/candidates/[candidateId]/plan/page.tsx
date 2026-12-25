import Link from "next/link";
import { redirect } from "next/navigation";
import { CircleAlert, Clock, FileText, Flag, Lock } from "lucide-react";
import { requirePrincipal } from "@/server/core/principal";
import { AccessError } from "@/server/core/errors";
import { candidatePath } from "@/server/candidates/candidate.contract";
import { readRole } from "@/server/roles/service";
import { readCandidatePlan } from "@/server/plans/interview-plan-query.service";
import { LocalTime } from "@/components/recruiter-shell";
import { Button } from "@/components/ui/button";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { WatchQueued } from "../../invite";

export const metadata = { title: "Interview plan · Screenly" };
const pill = "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border px-2 py-0.5 text-xs";
const card = "rounded-lg border border-border bg-card p-5";
// Exact, so the topics add up to the total: "10 min", or "3 min 20 s".
const length = (seconds: number) => [seconds >= 60 && `${Math.floor(seconds / 60)} min`, seconds % 60 > 0 && `${Math.round(seconds % 60)} s`].filter(Boolean).join(" ");

// S2: what the interviewer will ask this candidate. Read-only on purpose: there is nothing to edit here.
export default async function CandidatePlanPage({ params }: { params: Promise<{ roleId: string; candidateId: string }> }) {
  const path = candidatePath.safeParse(await params);
  let role, data;
  try {
    const principal = await requirePrincipal();
    if (path.success && path.data.candidateId) role = await readRole(principal, path.data.roleId);
    if (role) data = await readCandidatePlan(role, path.data!.candidateId!);
  } catch (error) {
    if (error instanceof AccessError && error.status === 401) redirect("/sign-in");
    return <><h1>Interview plan unavailable</h1><p role="alert" className="mb-4 text-muted-foreground">{error instanceof AccessError ? error.message : "We could not load this plan. Reload the page, or return to Roles."}</p><Link className="underline" href="/roles">Back to Roles</Link></>;
  }
  if (!role) return <><h1>Interview plan unavailable</h1><p role="alert" className="mb-4 text-muted-foreground">This plan does not exist, or you may not have access to it.</p><Link className="underline" href="/roles">Back to Roles</Link></>;
  const list = `/roles/${role.id}/candidates`;
  if (!data) return <section className={`${card} max-w-2xl`}><h1 className="text-xl!">Candidate not found</h1><p role="alert" className="mb-4 text-muted-foreground">This candidate is not in {role.title}. The link may be old, or the candidate was deleted.</p><Button asChild size="sm"><Link href={list}>Back to candidates</Link></Button></section>;
  const plan = data, name = plan.candidate.name.split(" ")[0];
  const before = plan.booked && plan.booked.startAtUtc.getTime() - 5 * 60_000 > Date.now();
  // One status line that stays on the page in every state, so a screen reader hears when the plan is done.
  const status = { waiting: "", building: "The plan is being built.", ready: "The plan is ready.", failed: "The plan could not be built.", removed: "", none: "" }[plan.state];
  const header = <><p role="status" className="sr-only">{status}</p><header className="mb-6">
      <p className="mb-2 text-xs text-muted-foreground"><Link className="underline" href={list}>{role.title}</Link> / Interview plan</p>
      <div className="mb-2 flex flex-wrap items-center gap-3"><h1 className="mb-0 min-w-0 break-words">Interview plan for {plan.candidate.name}</h1><span className={pill}><Lock size={12} aria-hidden="true" />Read-only</span></div>
      <p className="text-muted-foreground">{role.title} · {plan.booked ? <LocalTime value={plan.booked.startAtUtc.toISOString()} /> : "No booked time"} · {plan.durationSeconds / 60} minutes</p>
    </header>
    <p className="mb-6 flex gap-3 rounded-lg border border-border p-4 text-sm"><FileText size={18} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" /><span>Built for this candidate from the role&apos;s approved rubric{plan.rubricVersion === null ? "" : ` (v${plan.rubricVersion})`} and their resume. It can&apos;t be edited, and later changes to the rubric don&apos;t change it. To change what later candidates are asked, <Link className="underline" href={`/roles/${role.id}/plan`}>edit the role rubric</Link>.</span></p></>;
  if (plan.state === "building") return <>{header}<section aria-busy="true" className={card}>
    <p className="mb-4 flex flex-wrap items-center gap-3 text-sm text-muted-foreground"><span className={`${pill} text-accent`}><Clock size={12} aria-hidden="true" />Building</span><span>Resume uploaded <LocalTime value={plan.resumeAtUtc.toISOString()} />. Plans are usually ready in a few minutes; this page updates by itself.</span></p>
    {[1, 2, 3].map(item => <div key={item} aria-hidden="true" className="mt-4 h-20 rounded-lg bg-muted" />)}<WatchQueued /></section></>;
  if (plan.state === "failed") return <>{header}<section className={card}><p className={`${pill} mb-3 text-destructive`}><CircleAlert size={12} aria-hidden="true" />Not built</p>
    <h2 className="mb-2 text-base font-medium">We couldn&apos;t build this plan</h2>
    <p role="alert" className="mb-3 max-w-2xl text-muted-foreground">The planning service did not return a usable plan after several tries. {before ? `We try once more 5 minutes before the interview. If that also fails, the interview won't start and ${name} sees a message asking them to contact you.`
      : "The interview can't start without it. Use New link on the candidate list to start a new attempt."}</p>
    <p className="text-sm text-muted-foreground">Nothing was invented: a plan is only shown when it is complete and checked.</p></section></>;
  if (plan.state !== "ready") {
    const [title, text] = plan.state === "waiting" ? ["Waiting for the resume", `The plan is built after ${name} ${plan.booked ? "" : "books a time, "}agrees to the recording and uploads their resume.${plan.booked ? " They have until the interview starts." : ""}`]
      : plan.state === "removed" ? ["This plan was deleted", "Its questions quoted the resume, so they were deleted together with it."] : ["No plan was built", "The interview ended before a plan was ready."];
    return <>{header}<section className="rounded-lg border border-dashed border-border px-6 py-12 text-center"><FileText size={20} className="mx-auto mb-3 text-muted-foreground" aria-hidden="true" /><h2 className="mb-2 text-base font-medium">{title}</h2><p className="mx-auto max-w-md text-muted-foreground">{text}</p></section></>;
  }
  const topicSeconds = plan.topics.reduce((sum, topic) => sum + topic.budgetSeconds, 0), spare = plan.durationSeconds - topicSeconds - (plan.introMinutes + plan.closingMinutes) * 60;
  const split = `Introduction ${plan.introMinutes} min + topics ${length(topicSeconds)}${spare > 0 ? ` + spare ${length(spare)}` : ""} + closing ${plan.closingMinutes} min = ${plan.durationSeconds / 60} min`;
  const wide = (seconds: number) => ({ width: `${seconds / plan.durationSeconds * 100}%` });
  return <>{header}
    <section aria-labelledby="topics" className="mb-8"><div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h2 id="topics" className="mb-0 text-base font-medium">Topics, in order</h2><p className="text-sm text-muted-foreground">{split}</p></div>
      <div role="img" aria-label={split} className="mb-3 flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted"><span style={wide(plan.introMinutes * 60)} className="bg-muted-foreground/50" />{plan.topics.map(topic => <span key={topic.id} style={wide(topic.budgetSeconds)} className={topic.mustCover ? "bg-primary" : "bg-muted-foreground"} />)}{spare > 0 && <span style={wide(spare)} />}<span style={wide(plan.closingMinutes * 60)} className="bg-muted-foreground/50" /></div>
      <ol className="grid gap-3">{plan.topics.map((topic, index) => <li key={topic.id} className={card}>
        <div className="mb-2 flex flex-wrap items-center gap-3"><span aria-hidden="true" className="font-mono text-xs text-muted-foreground">{index + 1}</span><h3 className="mb-0 min-w-0 flex-1 break-words font-medium">{topic.id}</h3>{topic.mustCover && <span className={pill}><Flag size={12} aria-hidden="true" />Must cover</span>}<span className="text-sm tabular-nums text-muted-foreground">{length(topic.budgetSeconds)}</span></div>
        <p className="mb-2 break-words text-sm"><span className="text-muted-foreground">Why: </span>{topic.reason}</p>
        <div className="grid gap-1 border-l border-border pl-3 text-sm"><p className="break-words"><span className="text-muted-foreground">Opens with: </span>{topic.openingQuestion}</p>{topic.probes.length > 0 && <p className="break-words"><span className="text-muted-foreground">Follow-ups: </span>{topic.probes.join(" ")}</p>}</div>
      </li>)}</ol></section>
    <section aria-labelledby="reserve" className="mb-4"><h2 id="reserve" className="mb-1 text-base font-medium">Reserve questions</h2><p className="mb-3 text-sm text-muted-foreground">Used if a topic ends early or an answer needs a different angle. The easier version is for when the candidate is stuck.</p>
      <div className="overflow-x-auto rounded-lg border border-border" tabIndex={0} role="region" aria-labelledby="reserve"><Table><TableHeader><TableRow><TableHead scope="col">#</TableHead><TableHead scope="col">Type</TableHead><TableHead scope="col">Question</TableHead><TableHead scope="col">Easier version</TableHead></TableRow></TableHeader>
        <TableBody>{plan.reserveBank.map((item, index) => <TableRow key={item.id}><TableCell className="font-mono text-xs text-muted-foreground">{index + 1}</TableCell><TableCell>{item.kind === "technical" ? "Technical" : "Behavioural"}</TableCell><TableCell className="min-w-60">{item.question}</TableCell><TableCell className="min-w-48 text-muted-foreground">{item.easierVariant}</TableCell></TableRow>)}</TableBody></Table></div></section>
    <p className="break-words font-mono text-xs text-muted-foreground">Built <LocalTime value={plan.built.atUtc.toISOString()} /> · rubric v{plan.rubricVersion} · prompt {plan.built.prompt} · model {plan.built.model}</p>
  </>;
}
