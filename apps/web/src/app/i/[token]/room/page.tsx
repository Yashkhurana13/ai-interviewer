import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { configuration } from "@/server/core/config";
import { AccessError } from "@/server/core/errors";
import { readCandidateInvitation } from "@/server/candidates/candidate-access.service";
import { admissionCookie } from "@/server/candidates/invitations.service";
import { hasCurrentConsent } from "@/server/candidates/consent.service";
import { startLocked } from "@/server/scheduling/wait";
import { LiveRoom } from "@/components/live-room";

export const metadata = { title: "Interview · Screenly" };

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return <main className="mx-auto max-w-[760px] px-6 py-12"><h1>{title}</h1><div className="text-muted-foreground">{children}</div></main>;
}
const link = "mt-4 inline-block text-accent underline underline-offset-4";

export default async function InterviewRoomPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let access;
  try {
    const jar = await cookies();
    access = await readCandidateInvitation(token, jar.get(admissionCookie(token.split(".")[0]))?.value);
  } catch (error) {
    if (error instanceof AccessError) return <Notice title="This invite link is unavailable"><p>Ask the person who invited you for a new link.</p>
      <p className="mt-3">If you have taken this interview, <a className="underline underline-offset-4" href={`/i/${token}/done`}>see what happens next and your data choices</a>, or write to{" "}
        <a className="underline underline-offset-4" href={`mailto:${configuration().OWNER_EMAIL}?subject=Interview%20data`}>{configuration().OWNER_EMAIL}</a>.</p></Notice>;
    return <Notice title="We could not load your interview"><p>Check your connection and reload this page to try again.</p><a className={link} href={`/i/${token}/room`}>Reload the interview</a></Notice>;
  }
  const session = access.invite.session, contact = configuration().OWNER_EMAIL;
  if (session?.status === "Not started" && startLocked(session)) redirect(`/i/${token}/wait`);
  if (!session || !hasCurrentConsent(session.consent)) return <Notice title="Review consent before you join"><p>Read the current provider notice and agree to both choices. Your camera and microphone stay off until then.</p><a className={link} href={`/i/${token}`}>Review consent</a></Notice>;
  if (session.endedAtUtc || !["Not started", "In progress"].includes(session.status)) return <Notice title="This interview has ended">
    <p>Thank you for your time. Ask the person who invited you for a new link if you need another try.</p>
    <p className="mt-3">To ask about your data or have it deleted, write to <a className="underline underline-offset-4" href={`mailto:${contact}?subject=Interview%20data`}>{contact}</a>.</p>
    <a className={link} href={`/i/${token}/done`}>See what happens next and your data choices</a>
  </Notice>;
  if (!session.resumeObjectKey) return <Notice title="Upload your resume first"><p>Your resume helps us plan the interview questions.</p><a className={link} href={`/i/${token}/resume`}>Upload resume</a></Notice>;
  return <LiveRoom token={token} candidateName={access.invite.candidate.name} contact={contact} />;
}
