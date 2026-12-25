import { Clock, Mail, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { configuration } from "@/server/core/config";
import { dayText, timeText, zoneText } from "@/server/core/time-zone";
import { linkProblem } from "@/server/candidates/candidate-access.service";
import { BookedSteps } from "./steps";

// Why a link does not open. Null for a link that was replaced, or fixed to another browser: the
// calling page has its own words for that.
export async function LinkProblem({ problem }: { problem: Exclude<Awaited<ReturnType<typeof linkProblem>>, { kind: "unavailable" }> }) {
  const { EMAIL_TIME_ZONE: zone, INTERVIEW_REPLY_TO: recruiter } = configuration(), expired = problem.kind === "expired";
  return <><BookedSteps current={1} /><main className="mx-auto w-full max-w-[760px] px-6 py-10">
    <section className="rounded-lg border border-border bg-card p-6 sm:p-8">
      <p className={`mb-4 inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs ${expired ? "text-warning" : "text-destructive"}`}>{expired ? <Clock size={12} aria-hidden="true" /> : <X size={12} aria-hidden="true" />}{expired ? "Link expired" : "Link not recognised"}</p>
      <h1 className="text-2xl!">{expired ? "This booking link has expired" : "This link doesn't open an interview"}</h1>
      <p className="mb-5 text-muted-foreground">{expired ? `Booking links work for 7 days. This one expired on ${dayText(problem.atUtc, zone)} at ${timeText(problem.atUtc, zone)} ${zoneText(problem.atUtc, zone)}, before a time was booked. Ask the recruiter at ${problem.organisation} for a new link.`
        : "The link may be incomplete. Open it again from the email, or copy the whole link into the address bar. If it still doesn't work, ask the recruiter for a new one."}</p>
      <Button asChild size="sm"><a href={`mailto:${recruiter}?subject=Interview%20link`}><Mail aria-hidden="true" />Email the recruiter</a></Button>
    </section></main></>;
}
