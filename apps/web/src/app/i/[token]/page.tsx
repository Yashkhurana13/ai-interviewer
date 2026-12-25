import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Clock3, Mic, ShieldCheck } from "lucide-react";
import { configuration } from "@/server/core/config";
import { AccessError } from "@/server/core/errors";
import { offsetText, rangeText, zoneText } from "@/server/core/time-zone";
import { linkProblem, readCandidateInvitation } from "@/server/candidates/candidate-access.service";
import { admissionCookie } from "@/server/candidates/invitations.service";
import { hasCurrentConsent } from "@/server/candidates/consent.service";
import { currentDisclosure } from "@/server/providers/disclosures";
import { missedBooking } from "@/server/scheduling/wait";
import { LinkProblem } from "./book/link-problem";
import { BookedSteps } from "./book/steps";
import { ConsentForm } from "./consent-form";

export default async function ConsentPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ review?: string }> }) {
  const { token } = await params, { review } = await searchParams;
  let access, disclosure;
  try {
    const jar = await cookies();
    access = await readCandidateInvitation(token, jar.get(admissionCookie(token.split(".")[0]))?.value);
    disclosure = currentDisclosure();
  } catch (error) {
    const denied = error instanceof AccessError, problem = denied ? await linkProblem(token).catch(() => null) : null;
    if (problem && problem.kind !== "unavailable") return <LinkProblem problem={problem} />;
    return <main className="mx-auto max-w-[760px] px-6 py-12"><h1>{denied ? "This invite link is unavailable" : "We could not load your interview"}</h1>
      <p className="text-muted-foreground">{denied ? "Ask the person who invited you for a new link. No devices have been opened." : "Check your connection and reload this page to try again."}</p>
      {!denied && <a className="mt-4 inline-block underline underline-offset-4" href={`/i/${token}`}>Reload consent</a>}</main>;
  }
  const { invite, role, held } = access, session = invite.session;
  // An emailed link books a time first.
  if (invite.bookingRequired && !session) redirect(`/i/${token}/book`);
  // Everything is done, or the time went by: the emailed link opens the waiting page.
  if (missedBooking(session) || (!review && held && session?.scheduledStartUtc && session.resumeObjectKey && hasCurrentConsent(session.consent))) redirect(`/i/${token}/wait`);
  const start = session?.scheduledStartUtc, end = session?.scheduledEndUtc, zone = session?.timeZone;
  const minutes = Math.round(role.durationSeconds / 60), org = invite.organisation.name;
  return <>
    {start ? <BookedSteps current={2} /> : <nav aria-label="Interview progress" className="border-b border-border px-4 py-4">
      <ol className="mx-auto flex max-w-[712px] flex-wrap items-center justify-center gap-x-5 gap-y-3 text-sm">
        {["Consent", "Resume", "Device check", "Interview"].map((step, index) => <li key={step} aria-current={index === 0 ? "step" : undefined} className={`flex items-center gap-2 ${index === 0 ? "text-accent" : "text-muted-foreground"}`}>
          <span className={`grid size-6 shrink-0 place-items-center rounded-full border ${index === 0 ? "border-accent bg-accent text-background" : "border-border"}`}>{index + 1}</span>{step}{index === 0 && <span className="hidden text-xs sm:inline">· step 1 of 4</span>}
        </li>)}
      </ol>
    </nav>}
    <main className="mx-auto max-w-[760px] px-6 py-11">
      <h1 className="text-balance text-[30px]">Hi {invite.candidate.name.split(" ")[0]}, welcome to your first-round interview</h1>
      <p className="mb-7 text-muted-foreground">Before we start, here is what to expect and what we record. Read this, then agree below to continue.</p>
      {start && end && zone && <section aria-label="Your booked time" className="mb-6 rounded-lg border border-border bg-card p-6">
        <p className="text-sm text-muted-foreground">Your interview is booked for</p><p className="text-lg">{rangeText(start, end, zone)}</p>
        <p className="text-sm text-muted-foreground">{zoneText(start, zone)} ({offsetText(start, zone)}) · {rangeText(start, end, "UTC")} UTC</p>
      </section>}
      <section aria-labelledby="what-happens" className="mb-6 rounded-lg border border-border bg-card p-6">
        <h2 id="what-happens" className="mb-4 font-medium">What happens</h2>
        <ul className="grid gap-4">
          <li className="flex gap-3"><Clock3 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />About {minutes} minutes, by voice and video, in this browser tab.</li>
          <li className="flex gap-3"><Mic className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />An AI interviewer, not a person, asks about the role and the projects on your resume. You can interrupt, ask for a repeat or ask for a moment.</li>
          <li className="flex gap-3"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />A person at {org} reviews your answers and makes the decision. The AI never rejects you.</li>
        </ul>
      </section>
      <section aria-labelledby="what-recorded" className="mb-6 rounded-lg border border-border bg-card p-6">
        <h2 id="what-recorded" className="mb-3 font-medium">What we record, and why</h2>
        <div className="grid gap-3">
          <p>{disclosure.recording}</p><p>{disclosure.use}</p>
          <p>{disclosure.retention} <a href={`mailto:${configuration().OWNER_EMAIL}?subject=Interview%20data%20deletion`} className="text-accent underline underline-offset-4">Ask us to delete your data</a>.</p>
          <p className="text-[13px] text-muted-foreground">{disclosure.text}</p>
        </div>
      </section>
      <ConsentForm token={token} disclosure={disclosure} expiresAtUtc={invite.expiresAtUtc.toISOString()} sessionId={held ? session?.id : undefined} accepted={hasCurrentConsent(invite.session?.consent ?? null)} />
    </main>
  </>;
}
