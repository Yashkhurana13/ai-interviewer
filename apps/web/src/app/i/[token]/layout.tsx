import { ThemeSwitch } from "@/app/sign-in/controls";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { readCandidateInvitation } from "@/server/candidates/candidate-access.service";
import { admissionCookie } from "@/server/candidates/invitations.service";

export const metadata = { title: "Interview consent · Screenly", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default async function CandidateLayout({ children, params }: { children: React.ReactNode; params: Promise<{ token: string }> }) {
  const { token } = await params;
  let role;
  try {
    const jar = await cookies();
    role = (await readCandidateInvitation(token, jar.get(admissionCookie(token.split(".")[0]))?.value)).role;
  } catch { /* The page supplies the access or retry message. */ }
  return <div className="min-h-svh text-base">
    <header className="relative flex min-h-14 flex-wrap items-center gap-x-6 gap-y-2 border-b border-border px-4 py-3 pr-16 sm:px-6 sm:pr-16">
      <div className="flex items-center gap-2.5 font-medium"><span className="grid size-7 place-items-center rounded-md bg-primary text-sm text-primary-foreground" aria-hidden="true">S</span>Screenly</div>
      {role && <p className="break-words text-sm text-muted-foreground"><span className="text-foreground">{role.title}</span> · {Math.round(role.durationSeconds / 60)}-minute interview</p>}
      {/* The interview room shows its clock and connection here. */}
      <div id="candidate-header-status" className="ml-auto flex flex-wrap items-center justify-end gap-3 empty:hidden" />
      <div className="[&_.theme-switch]:top-1.5"><ThemeSwitch /></div>
    </header>
    <Suspense fallback={<p role="status" className="mx-auto max-w-[760px] px-6 py-12 text-muted-foreground">Loading your interview…</p>}>{children}</Suspense>
  </div>;
}
