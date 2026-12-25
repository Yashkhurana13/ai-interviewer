import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Check } from "lucide-react";
import { AccessError } from "@/server/core/errors";
import { readCandidateInvitation } from "@/server/candidates/candidate-access.service";
import { admissionCookie } from "@/server/candidates/invitations.service";
import { hasCurrentConsent } from "@/server/candidates/consent.service";
import { DeviceCheck } from "@/components/device-check";
import { startLocked } from "@/server/scheduling/wait";
import { BookedSteps } from "../book/steps";

export const metadata = { title: "Check your devices · Screenly" };
export default async function DeviceCheckPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let access;
  try {
    const jar = await cookies();
    access = await readCandidateInvitation(token, jar.get(admissionCookie(token.split(".")[0]))?.value);
  } catch (error) {
    const denied = error instanceof AccessError;
    return <main className="mx-auto max-w-[1040px] px-6 py-12"><h1>{denied ? "This invite link is unavailable" : "We could not load your device check"}</h1><p className="text-muted-foreground">{denied ? "Ask the person who invited you for a new link." : "Check your connection and reload this page to try again."}</p>{!denied && <a className="mt-4 inline-block underline underline-offset-4" href={`/i/${token}/check`}>Reload device check</a>}</main>;
  }
  const session = access.invite.session, booked = !!session?.scheduledStartUtc;
  // A booked interview opens its devices only through Start on the waiting page.
  if (startLocked(session)) redirect(`/i/${token}/wait`);
  if (!hasCurrentConsent(access.invite.session?.consent ?? null)) return <main className="mx-auto max-w-[1040px] px-6 py-12"><h1>Review consent before checking devices</h1><p className="mb-4 text-muted-foreground">Read the current provider notice and agree to both choices before using your camera or microphone.</p><a className="underline underline-offset-4" href={`/i/${token}`}>Review consent</a></main>;
  if (!access.invite.session?.resumeObjectKey) return <main className="mx-auto max-w-[1040px] px-6 py-12"><h1>Upload your resume first</h1><p className="mb-4 text-muted-foreground">Your resume helps us plan the interview questions.</p><a className="underline underline-offset-4" href={`/i/${token}/resume`}>Upload resume</a></main>;
  return <>
    {booked ? <BookedSteps current={5} /> : <nav aria-label="Interview progress" className="border-b border-border px-4 py-4">
      <ol className="mx-auto flex max-w-[992px] flex-wrap items-center gap-x-6 gap-y-3 text-sm">
        {["Consent", "Resume", "Device check", "Interview"].map((step, index) => <li key={step} aria-current={index === 2 ? "step" : undefined} className={`flex items-center gap-2 ${index === 2 ? "text-accent" : "text-muted-foreground"}`}>
          <span className={`grid size-6 shrink-0 place-items-center rounded-full border ${index === 2 ? "border-accent bg-accent text-background" : "border-border"}`}>{index < 2 ? <Check className="size-3.5 text-success" aria-hidden="true" /> : index + 1}</span>{step}{index <= 2 && <span className="hidden text-xs text-muted-foreground sm:inline">{index < 2 ? "· done" : "· step 3 of 4"}</span>}
        </li>)}
      </ol>
    </nav>}
    <main className="mx-auto w-full max-w-[1040px] px-6 py-11">
      <h1 className="text-3xl!">Check your camera, microphone and connection</h1>
      <p className="mb-6 text-muted-foreground">This takes about a minute. Then you answer one practice question, so you know how it feels before the real interview.</p>
      <DeviceCheck token={token} candidateName={access.invite.candidate.name} />
    </main>
  </>;
}
