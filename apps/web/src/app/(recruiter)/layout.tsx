import { redirect } from "next/navigation";
import Link from "next/link";
import { cookies } from "next/headers";
import { requirePrincipal } from "@/server/core/principal";
import { AccessError } from "@/server/core/errors";
import { RecruiterShell } from "@/components/recruiter-shell";

export const dynamic = "force-dynamic";
export default async function RecruiterLayout({ children }: { children: React.ReactNode }) {
  const defaultOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  let principal;
  try { principal = await requirePrincipal(); }
  catch (error) {
    if (error instanceof AccessError && error.status === 401) redirect("/sign-in");
    return <main className="p-6"><h1>Access unavailable</h1><p role="alert">{error instanceof AccessError ? error.message : "We could not check your access. Try again shortly."}</p><Link className="underline" href="/sign-in">Return to sign-in</Link></main>;
  }
  return <><a href="#main-content" className="sr-only focus:not-sr-only">Skip to content</a><RecruiterShell defaultOpen={defaultOpen} organisation={principal.organisation.name} email={principal.email}>{children}</RecruiterShell></>;
}
