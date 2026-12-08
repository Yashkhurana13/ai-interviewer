import { Mic, AlertCircle } from "lucide-react";
import { redirect } from "next/navigation";
import { auth } from "@/server/core/auth";
import { requirePrincipal } from "@/server/core/principal";
import { AccessError } from "@/server/core/errors";
import { configuration } from "@/server/core/config";
import { OwnerLogin, SignOutButton, ThemeSwitch } from "./controls";

export const dynamic = "force-dynamic";

export default async function SignIn() {
  const session = await auth();
  let failure = "";
  if (session) {
    try { await requirePrincipal(); }
    catch (error) { failure = error instanceof AccessError ? error.message : "We could not check your access. Try again shortly."; }
    if (!failure) redirect("/roles");
  }
  return <><ThemeSwitch /><main className="sign-in-layout">
    <div className="sign-in-content">
      <div className="brand"><span className="brand-mark"><Mic size={18} aria-hidden="true" /></span><span>AI Interviewer</span></div>
      <section className="sign-in-card" aria-labelledby="sign-in-heading">
        <h1 id="sign-in-heading">{session ? "Access unavailable" : `Sign in to ${configuration().ORGANISATION_NAME}`}</h1>
        <p className="description">Set up roles, approve interview plans and read scorecards.</p>
        {failure && <p role="alert" className="error-message"><AlertCircle size={16} aria-hidden="true" />{failure}</p>}
        {session ? <SignOutButton /> : <OwnerLogin />}
        {!session && <p className="candidate-note">Candidates do not sign in. They join from the invite link they were sent.</p>}
      </section>
      <p className="retention-note">Recordings and resumes are kept for 90 days, then deleted.</p>
    </div>
  </main></>;
}
