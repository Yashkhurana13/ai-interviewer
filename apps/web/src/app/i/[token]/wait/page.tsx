import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AlertCircle, ArrowRight, Check, Clock, Lock, Mail, Mic, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { configuration } from "@/server/core/config";
import { AccessError } from "@/server/core/errors";
import { rangeText, timeText, zoneText } from "@/server/core/time-zone";
import { linkProblem, readCandidateInvitation } from "@/server/candidates/candidate-access.service";
import { hasCurrentConsent } from "@/server/candidates/consent.service";
import { admissionCookie } from "@/server/candidates/invitations.service";
import { planProgress } from "@/server/plans/interview-plan-query.service";
import { countdown, missedBooking, waitState } from "@/server/scheduling/wait";
import { LinkProblem } from "../book/link-problem";
import { BookedSteps } from "../book/steps";
import { KeepCurrent } from "./keep-current";

export const metadata = { title: "Your interview · Screenly" };
const card = "mb-6 rounded-lg border border-border bg-card p-6";
const plural = (count: number) => `${count} ${count === 1 ? "minute" : "minutes"}`;

export default async function WaitPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let access;
  try { access = await readCandidateInvitation(token, (await cookies()).get(admissionCookie(token.split(".")[0]))?.value); }
  catch (error) {
    const denied = error instanceof AccessError, problem = denied ? await linkProblem(token).catch(() => null) : null;
    if (problem && problem.kind !== "unavailable") return <LinkProblem problem={problem} />;
    return <main className="mx-auto max-w-[760px] px-6 py-12"><h1>{denied ? "This invite link is unavailable" : "We could not load your interview"}</h1>
      <p className="text-muted-foreground">{denied ? "Ask the person who invited you for a new link." : "Check your connection and reload this page to try again."}</p>
      {!denied && <a className="mt-4 inline-block underline underline-offset-4" href={`/i/${token}/wait`}>Reload this page</a>}</main>;
  }
  const { invite, role } = access, session = invite.session, now = new Date();
  if (!session) redirect(`/i/${token}`);
  const { scheduledStartUtc: start, scheduledEndUtc: end, timeZone: zone } = session;
  if (!start || !end || !zone) redirect(`/i/${token}/check`);
  const missed = missedBooking(session, now), { phase, minutes, ago } = waitState(start, end, now);
  if (!missed) {
    if (phase === "over" || !["Not started", "In progress"].includes(session.status)) redirect(`/i/${token}/done`);
    if (!hasCurrentConsent(session.consent)) redirect(`/i/${token}`);
    if (!session.resumeObjectKey) redirect(`/i/${token}/resume`);
  }
  const { INTERVIEW_REPLY_TO: recruiter } = configuration(), at = (moment: Date) => timeText(moment, zone);
  // Joining needs the plan, so from the start on the page says when it is not there yet or will not come.
  const plan = missed || phase === "locked" || session.status !== "Not started" ? "ready" : await planProgress(invite.organisationId, session.id);
  const state = missed ? "missed" : plan === "failed" ? "not-ready" : plan === "building" ? "preparing" : phase;
  const time = `${rangeText(start, end, zone)} ${zoneText(start, zone)}`;
  const { badge, icon: Icon, tone, title, lead } = {
    locked: { badge: "You're all set", icon: Check, tone: "text-success", title: `Your interview is ready to start at ${at(start)}`, lead: minutes > 10 ? "You can wait here, or come back at your time. We'll email a reminder 10 minutes before." : "You can wait here." },
    unlocked: { badge: "It's time", icon: Check, tone: "bg-accent-soft text-accent", title: "Your interview is ready", lead: "Start when you are ready. First comes a 2-minute device check." },
    late: { badge: `Started at ${at(start)}`, icon: Clock, tone: "text-warning", title: "You can still join", lead: `Your interview started ${plural(ago)} ago.` },
    preparing: { badge: "Almost ready", icon: Clock, tone: "text-warning", title: "We are still preparing your interview", lead: "It is built from your resume and usually takes a few minutes. Keep this tab open: Start unlocks by itself." },
    "not-ready": { badge: "Can't start", icon: AlertCircle, tone: "text-destructive", title: "We couldn't get the interview ready", lead: "Sorry. This is a problem on our side." },
    missed: { badge: "Missed", icon: X, tone: "text-warning", title: "This interview time has passed", lead: `Your time was ${time}.` },
  }[state as Exclude<typeof state, "over">];
  const write = <Button asChild size="sm"><a href={`mailto:${recruiter}?subject=Interview%20time`}><Mail aria-hidden="true" />Email the recruiter</a></Button>;

  return <><BookedSteps current={4} /><main className="mx-auto w-full max-w-[760px] px-6 py-10">
    <p className={`mb-3 inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs ${tone}`}><Icon size={12} aria-hidden="true" />{badge}</p>
    {/* Announced when the page changes by itself. */}
    <div role="status"><h1 className="text-balance text-3xl!">{title}</h1></div>
    <p className="mb-6 text-muted-foreground">{lead}</p>
    <section aria-label="Your interview" className={card}><dl className="grid gap-5 sm:grid-cols-2">
      <div className="min-w-0"><dt className="text-sm text-muted-foreground">Candidate</dt><dd className="break-words">{invite.candidate.name}</dd></div>
      <div className="min-w-0"><dt className="text-sm text-muted-foreground">Role</dt><dd className="break-words">{role.title} at {invite.organisation.name}</dd></div>
      <div className="sm:col-span-2"><dt className="text-sm text-muted-foreground">Your time</dt><dd>{time}
        <p className="text-sm text-muted-foreground">{rangeText(start, end, "UTC")} UTC</p></dd></div>
    </dl></section>
    {state === "missed" && <section aria-label="What you can do" className={card}>
      <p className="mb-3">This link no longer opens the interview. If you missed it, email the recruiter and ask about a new time.</p>
      <div className="flex flex-wrap gap-2">{write}<Button asChild size="sm" variant="secondary"><a href={`/i/${token}/done`}>See your data options</a></Button></div>
    </section>}
    {state === "not-ready" && <section aria-label="What you can do" className={card}>
      <p className="mb-3">Nothing is wrong on your side. The interviewer could not be prepared in time, so the interview can&apos;t start now. Please email the recruiter to arrange another time.</p>{write}
    </section>}
    {state === "late" && <section aria-label="Time left" className="mb-6 flex gap-3 rounded-lg border border-warning bg-card p-4">
      <Clock className="mt-1 size-4 shrink-0 text-warning" aria-hidden="true" />
      <div><p className="font-medium">You have {plural(minutes)} left</p><p className="text-sm text-muted-foreground">The interview still ends at {at(end)} as booked. The interviewer fits its most important questions into the time left.</p></div>
    </section>}
    {(state === "locked" || state === "preparing" || state === "unlocked" || state === "late") && <>
      <KeepCurrent startAt={start.toISOString()} endAt={end.toISOString()} serverNow={now.toISOString()} shown={`${phase}:${minutes}`} asking={state === "preparing"} />
      <section aria-label="Start" className={`${card} grid justify-items-center gap-3 text-center`}>
        {state === "locked" || state === "preparing" ? <>{state === "locked" && <><p className="text-sm text-muted-foreground">Starts in</p><p className="text-3xl tabular-nums">{countdown(minutes)}</p></>}
          <Button type="button" disabled aria-describedby="start-help"><Lock aria-hidden="true" />Start interview</Button></>
          : <Button asChild><a href={`/i/${token}/check`} aria-describedby="start-help">Start interview<ArrowRight aria-hidden="true" /></a></Button>}
        <p id="start-help" className="max-w-[400px] text-sm text-muted-foreground">{state === "locked" ? `Start unlocks at ${at(start)}. Keep this tab open and it unlocks by itself; there is no need to refresh.`
          : state === "preparing" ? `The interview still ends at ${at(end)} as booked.`
          : state === "late" ? "The device check takes about 2 minutes and counts toward your remaining time." : `The interview ends at ${at(end)}.`}</p>
      </section>
      <section aria-labelledby="before" className={card}>
        <h2 id="before" className="mb-3 font-medium">Before you start</h2>
        <ul className="grid gap-3">
          <li className="flex gap-3"><Check className="mt-1 size-4 shrink-0 text-success" aria-hidden="true" /><span>Consent given <a className="ml-1 text-sm text-muted-foreground underline underline-offset-4" href={`/i/${token}?review=1`}>Review consent</a></span></li>
          <li className="flex gap-3"><Check className="mt-1 size-4 shrink-0 text-success" aria-hidden="true" />Resume uploaded</li>
          <li className="flex gap-3"><Mic className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />Use Chrome or Edge on a computer, in a quiet room. Headphones help.</li>
        </ul>
      </section>
    </>}
  </main></>;
}
