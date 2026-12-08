import Link from "next/link";
import { Mic, AlertCircle } from "lucide-react";
import { auth, signOut } from "@/server/core/auth";
import { requirePrincipal } from "@/server/core/principal";
import { AccessError } from "@/server/core/errors";
import { configuration } from "@/server/core/config";
import { GoogleForm, GoogleSignIn, ThemeSwitch } from "./controls";

export const dynamic = "force-dynamic";

export default async function SignIn({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const session = await auth();
  let account: Awaited<ReturnType<typeof requirePrincipal>> | null = null;
  let failure = error === "AccessDenied" ? "This Google account does not have access. Ask your organisation admin for access." :
    error ? "We could not sign you in. Try Google sign-in again." : "";
  if (session?.user.id) {
    try { account = await requirePrincipal(); }
    catch (error) { failure = error instanceof AccessError ? error.message : "We could not check your access. Try again shortly."; }
  }
  async function leave() { "use server"; await signOut({ redirectTo: "/sign-in" }); }
  return <><ThemeSwitch /><main className="sign-in-layout">
    <div className="sign-in-content">
      <div className="brand"><span className="brand-mark"><Mic size={18} aria-hidden="true" /></span><span>AI Interviewer</span></div>
      <section className="sign-in-card" aria-labelledby="sign-in-heading">
        <h1 id="sign-in-heading">{account ? "Signed in to" : session ? "Access unavailable" : "Sign in to"}{!session || account ? ` ${account?.organisation.name ?? configuration().ORGANISATION_NAME}` : ""}</h1>
        <p className="description">{account ? account.email : "Set up roles, approve interview plans and read scorecards."}</p>
        {failure && <p role="alert" className="error-message"><AlertCircle size={16} aria-hidden="true" />{failure}</p>}
        {account && <p className="mb-4"><Link className="underline" href="/roles">Open roles</Link></p>}
        {session ? <GoogleForm action={leave}>Sign out</GoogleForm> : <GoogleSignIn>
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M21 12.2c0-.7-.1-1.4-.2-2.1H12v4h5a4.3 4.3 0 0 1-1.9 2.8v2.3h3.1c1.8-1.7 2.8-4 2.8-7Z" fill="var(--google-blue)"/>
            <path d="M12 21c2.5 0 4.6-.8 6.2-2.2l-3.1-2.3c-.9.6-1.9.9-3.1.9a5.4 5.4 0 0 1-5.1-3.7H3.7v2.4A9.3 9.3 0 0 0 12 21Z" fill="var(--google-green)"/>
            <path d="M6.9 13.7a5.4 5.4 0 0 1 0-3.4V7.9H3.7a9 9 0 0 0 0 8.2l3.2-2.4Z" fill="var(--google-yellow)"/>
            <path d="M12 6.6c1.4 0 2.6.5 3.5 1.4l2.7-2.7A9 9 0 0 0 3.7 7.9l3.2 2.4A5.4 5.4 0 0 1 12 6.6Z" fill="var(--google-red)"/>
          </svg>
          Sign in with Google</GoogleSignIn>}
        {!session && <p className="candidate-note">Candidates do not sign in. They join from the invite link they were sent.</p>}
      </section>
      <p className="retention-note">Recordings and resumes are kept for 90 days, then deleted.</p>
    </div>
  </main></>;
}
