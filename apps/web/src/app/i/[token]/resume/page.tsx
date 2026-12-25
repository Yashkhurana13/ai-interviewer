import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Check } from "lucide-react";
import { AccessError } from "@/server/core/errors";
import { readCandidateInvitation } from "@/server/candidates/candidate-access.service";
import { admissionCookie } from "@/server/candidates/invitations.service";
import { hasCurrentConsent } from "@/server/candidates/consent.service";
import { ResumeForm } from "./resume-form";
import { missedBooking } from "@/server/scheduling/wait";
import { BookedSteps } from "../book/steps";

export const metadata = { title: "Upload your resume · Screenly" };
export default async function ResumePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let access;
  try {
    const jar = await cookies();
    access = await readCandidateInvitation(token, jar.get(admissionCookie(token.split(".")[0]))?.value);
  } catch (error) {
    const denied = error instanceof AccessError;
    return <main className="mx-auto max-w-[760px] px-6 py-12"><h1>{denied ? "This invite link is unavailable" : "We could not load your resume upload"}</h1><p className="text-muted-foreground">{denied ? "Ask the person who invited you for a new link." : "Check your connection and reload this page to try again."}</p>{!denied && <a className="mt-4 inline-block underline underline-offset-4" href={`/i/${token}/resume`}>Reload resume upload</a>}</main>;
  }
  const session = access.invite.session, booked = !!session?.scheduledStartUtc;
  if (missedBooking(session)) redirect(`/i/${token}/wait`);
  if (!hasCurrentConsent(access.invite.session?.consent ?? null)) return <main className="mx-auto max-w-[760px] px-6 py-12"><h1>Review consent before uploading</h1><p className="mb-4 text-muted-foreground">Read the current provider notice and agree to both choices before we process your resume.</p><a className="underline underline-offset-4" href={`/i/${token}`}>Review consent</a></main>;
  return <>
    {booked ? <BookedSteps current={3} /> : <nav aria-label="Interview progress" className="border-b border-border px-4 py-4">
      <ol className="mx-auto flex max-w-[760px] flex-wrap items-center gap-x-6 gap-y-3 text-sm">
        {["Consent", "Resume", "Device check", "Interview"].map((step, index) => <li key={step} aria-current={index === 1 ? "step" : undefined} className={`flex items-center gap-2 ${index === 1 ? "text-accent" : "text-muted-foreground"}`}>
          <span className={`grid size-6 shrink-0 place-items-center rounded-full border ${index === 1 ? "border-accent bg-accent text-background" : "border-border"}`}>{index === 0 ? <Check className="size-3.5 text-success" aria-hidden="true" /> : index + 1}</span>{step}{index <= 1 && <span className="hidden text-xs text-muted-foreground sm:inline">{index === 0 ? "· done" : "· step 2 of 4"}</span>}
        </li>)}
      </ol>
    </nav>}
    <main className="mx-auto w-full max-w-[760px] px-6 py-11">
      <h1 className="text-3xl!">Upload your resume</h1>
      <p className="mb-6 text-muted-foreground">{access.invite.organisation.name} uses it to plan your questions, including the project deep-dive on your own work. Only the people hiring at {access.invite.organisation.name} can see it.</p>
      <ResumeForm token={token} uploaded={Boolean(session?.resumeObjectKey)} booked={booked} />
    </main>
  </>;
}
