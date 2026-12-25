import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ArrowRight, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { configuration } from "@/server/core/config";
import { AccessError } from "@/server/core/errors";
import { dayText, offsetText, timeText, zoneText } from "@/server/core/time-zone";
import { linkProblem, readCandidateInvitation } from "@/server/candidates/candidate-access.service";
import { admissionCookie } from "@/server/candidates/invitations.service";
import { candidateOverview } from "@/server/scheduling/booking.service";
import { BookingForm, WatchEmail } from "./booking-form";
import { LinkProblem } from "./link-problem";
import { BookedSteps } from "./steps";

export const metadata = { title: "Book your interview · Screenly" };
export default async function BookPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let me, bookingRequired;
  try {
    const secret = (await cookies()).get(admissionCookie(token.split(".")[0]))?.value;
    bookingRequired = (await readCandidateInvitation(token, secret)).invite.bookingRequired;
    me = await candidateOverview(token, secret);
  } catch (error) {
    const denied = error instanceof AccessError, problem = denied ? await linkProblem(token).catch(() => null) : null;
    if (problem && problem.kind !== "unavailable") return <LinkProblem problem={problem} />;
    return <main className="mx-auto max-w-[760px] px-6 py-12"><h1>{denied ? "This invite link is unavailable" : "We could not load the free times"}</h1>
      <p className="text-muted-foreground">{denied ? "Ask the person who invited you for a new link." : "Check your connection and reload this page to try again."}</p>
      {!denied && <a className="mt-4 inline-block underline underline-offset-4" href={`/i/${token}/book`}>Reload this page</a>}</main>;
  }
  // A link made before booking existed opens the interview directly.
  if (!bookingRequired) redirect(`/i/${token}`);
  const { SLOT_HORIZON_DAYS: days, MAX_CONCURRENT_INTERVIEWS: capacity, INTERVIEW_REPLY_TO: recruiter } = configuration();
  const minutes = Math.round(me.durationSeconds / 60);
  if (!me.booking) return <><BookedSteps current={1} /><main className="mx-auto w-full max-w-[760px] px-6 py-11">
    <h1 className="text-balance text-3xl!">Hi {me.name.split(" ")[0]}, pick a time for your interview</h1>
    <p className="mb-6 text-muted-foreground">The interview takes {minutes} minutes, by voice and video, in this browser. Choose any free time in the next {days} days.</p>
    <BookingForm token={token} days={days} oneAtATime={capacity === 1} recruiter={recruiter} linkExpiresAt={me.linkExpiresAt} />
  </main></>;
  const { timeZone: zone } = me.booking, start = new Date(me.booking.scheduledStart), end = new Date(me.booking.endAt);
  return <><BookedSteps current={1} /><main className="mx-auto w-full max-w-[760px] px-6 py-10">
    <p className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs text-success"><Check size={12} aria-hidden="true" />Booked</p>
    <h1 id="booked" tabIndex={-1} className="text-3xl! outline-none">Your interview is booked</h1>
    <section aria-label="Your time" className="mt-4 mb-6 rounded-lg border border-border bg-card p-6">
      <p className="text-xl">{dayText(start, zone)}, {timeText(start, zone)}–{timeText(end, zone)}</p>
      <p>{zoneText(start, zone)} ({offsetText(start, zone)})</p>
      <p className="mb-3 text-muted-foreground">That is {dayText(start, "UTC")}, {timeText(start, "UTC")}–{timeText(end, "UTC")} UTC.</p>
      <p role="status" className="break-words text-sm text-muted-foreground">{me.confirmationEmail === "sent" ? `We emailed a confirmation to ${me.email}, and we'll email a reminder 10 minutes before the start.`
        : me.confirmationEmail === "failed" ? `Your time is booked, but we could not send the confirmation to ${me.email}. Keep the link you used to open this page.`
        : `We are sending a confirmation to ${me.email}. We'll also email a reminder 10 minutes before the start.`}</p>
      {me.confirmationEmail === "queued" && <WatchEmail />}
    </section>
    <section aria-labelledby="next" className="mb-6 rounded-lg border border-border bg-card p-6">
      <h2 id="next" className="mb-3 font-medium">What happens next</h2>
      <ol className="grid list-decimal gap-2.5 pl-5">
        <li><span className="font-medium">Now, about 5 minutes:</span> read what we record, agree, and upload your resume. The interviewer uses your resume to plan its questions.</li>
        <li><span className="font-medium">At your time:</span> open the link from the email. The Start button unlocks at {timeText(start, zone)}.</li>
        <li><span className="font-medium">Then:</span> a 2-minute device check, and the interview. It ends at {timeText(end, zone)} even if you start late.</li>
      </ol>
    </section>
    <div className="flex flex-wrap items-center justify-between gap-4"><p className="text-sm text-muted-foreground">Need a different time? Email <a className="underline underline-offset-4" href={`mailto:${recruiter}?subject=Interview%20time`}>{recruiter}</a>.</p>
      <Button asChild><a href={`/i/${token}`}>Continue to consent<ArrowRight aria-hidden="true" /></a></Button></div>
  </main></>;
}
