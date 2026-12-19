import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { requirePrincipal } from "@/server/core/principal";
import { AccessError } from "@/server/core/errors";
import { readRole } from "@/server/roles/service";
import { latestPlan, planHistory } from "@/server/plans/draft.service";
import { GenerateDraft } from "./generate-draft";
import { PlanEditor } from "./plan-editor";

export const metadata = { title: "Interview plan · Screenly" };

function UnavailablePlan() {
  return <><h1>Plan unavailable</h1><p role="alert" className="mb-4 text-muted-foreground">We could not load this interview plan.</p><Link className="underline" href="/roles">Back to Roles</Link></>;
}

export default async function PlanPage({ params, searchParams }: PageProps<"/roles/[roleId]/plan">) {
  const id = z.uuid().safeParse((await params).roleId);
  if (!id.success) notFound();

  const query = z.coerce.number().int().positive().safeParse((await searchParams).version);
  const requested = (await searchParams).version;
  if (requested !== undefined && !query.success) notFound();
  let role, plan, history;
  try {
    role = await readRole(await requirePrincipal(), id.data);
    if (role) {
      plan = await latestPlan(role, undefined, requested === undefined ? undefined : query.data);
      history = await planHistory(role);
    }
  } catch (error) {
    if (error instanceof AccessError && error.status === 401) redirect("/sign-in");
    return <UnavailablePlan />;
  }
  if (!role || (requested !== undefined && !plan)) return <UnavailablePlan />;

  return <>
    <nav className="mb-3 text-sm text-muted-foreground" aria-label="Breadcrumb"><Link className="underline" href="/roles">Roles</Link> / {role.title} / Plan</nav>
    {!plan && <div className="mb-6"><h1>Interview plan</h1><p className="text-muted-foreground">{role.title} · {role.seniority} · {role.durationSeconds / 60} minutes</p></div>}
    <GenerateDraft roleId={role.id} ready={Boolean(plan)} testDataOnly={process.env.PROVIDER_PROFILE === "dev"} />
    {plan && history && <PlanEditor key={`${role.id}:${requested ?? "latest"}:${plan.version}`} role={role} initial={plan} history={history} requestedVersion={requested === undefined ? undefined : query.data} />}
  </>;
}
