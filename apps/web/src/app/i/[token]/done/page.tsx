import { cookies } from "next/headers";
import { Check, Mail, ShieldCheck } from "lucide-react";
import { configuration } from "@/server/core/config";
import { AccessError } from "@/server/core/errors";
import { readClosing } from "@/server/candidates/closing.service";
import { bookedInterviewEnd } from "@/server/interviews/end.service";
import { admissionCookie } from "@/server/candidates/invitations.service";
import { ClosingForm } from "./closing-form";

export const metadata = { title: "Thank you · Screenly" };
const card = "mt-6 rounded-lg border border-border bg-card px-6 py-5";

export default async function ClosingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // The contact address is shown even when the page cannot be: it is how to ask about or delete data.
  const contact = configuration().OWNER_EMAIL, pad = (value: number) => String(value).padStart(2, "0");
  const write = <a className="underline underline-offset-4" href={`mailto:${contact}?subject=Interview%20data`}>{contact}</a>;
  let closing;
  try {
    closing = await readClosing(token, (await cookies()).get(admissionCookie(token.split(".")[0]))?.value, bookedInterviewEnd);
  } catch (error) {
    if (!(error instanceof AccessError)) return <main className="mx-auto max-w-[760px] px-6 py-12"><h1>We could not load this page</h1>
      <p className="text-muted-foreground">Check your connection and reload this page to try again.</p>
      <a className="mt-4 inline-block text-accent underline underline-offset-4" href={`/i/${token}/done`}>Reload this page</a></main>;
    return <main className="mx-auto max-w-[760px] px-6 py-12"><h1>This page is unavailable</h1>
      <p className="text-muted-foreground">Your invite link has expired, or this is not the browser you used for the interview. To ask about your data or have it deleted, write to {write}.</p></main>;
  }
  if (!closing.ended) return <main className="mx-auto max-w-[760px] px-6 py-12"><h1>Your interview has not ended</h1>
    <a className="mt-4 inline-block text-accent underline underline-offset-4" href={`/i/${token}/room`}>Go back to the interview</a></main>;
  return <main className="mx-auto max-w-[680px] px-6 py-12">
    {closing.missed ? <><h1 className="text-3xl">Your data options</h1><p className="text-muted-foreground">You did not take this interview, so nothing was recorded.</p></> : <>
    <span className="mb-4 grid size-11 place-items-center rounded-full bg-accent-soft text-accent"><Check className="size-5" aria-hidden="true" /></span>
    <h1 className="text-3xl">Thank you, {closing.firstName}</h1>
    <p className="text-muted-foreground">{closing.completed ? "Your interview is complete." : "Your interview has ended."}
      {closing.seconds !== null && <> It took <span className="font-mono">{pad(Math.floor(closing.seconds / 60))}:{pad(closing.seconds % 60)}</span>.</>} You can close this tab.</p>
    <section aria-labelledby="next-title" className={card}>
      <h2 id="next-title" className="mb-3 font-medium">What happens next</h2>
      <p className="mb-3 flex gap-3"><ShieldCheck className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />A person at Screenly reviews your interview and makes the decision. Nothing is decided automatically, and no one is rejected by the AI.</p>
      <p className="flex gap-3"><Mail className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />You will hear from the Screenly hiring team by email, not from the AI.</p>
    </section>
    </>}
    <ClosingForm token={token} missed={closing.missed} sessionId={closing.sessionId} contact={contact} retentionDays={closing.retentionDays} deleteAfter={closing.deleteAfter}
      rating={closing.rating} deletionRequested={closing.deletionRequested} />
  </main>;
}
