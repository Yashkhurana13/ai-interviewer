import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { requirePrincipal } from "@/server/core/principal";
import { AccessError } from "@/server/core/errors";
import { readRole } from "@/server/roles/service";
import { latestPlan } from "@/server/plans/draft.service";
import { GenerateDraft } from "./generate-draft";

const sections = { intro: "Intro", technical: "Technical", projects: "Project deep-dive", close: "Close" } as const;
const scores = { "1": "Weak", "3": "Solid", "5": "Strong" } as const;

export const metadata = { title: "Interview plan · Screenly" };

export default async function PlanPage({ params }: PageProps<"/roles/[roleId]/plan">) {
  const id = z.uuid().safeParse((await params).roleId);
  if (!id.success) notFound();

  let role, plan;
  try {
    role = await readRole(await requirePrincipal(), id.data);
    if (role) plan = await latestPlan(role);
  } catch (error) {
    if (error instanceof AccessError && error.status === 401) redirect("/sign-in");
    return <><h1>Plan unavailable</h1><p role="alert" className="mb-4 text-muted-foreground">We could not load this interview plan.</p><Link className="underline" href="/roles">Back to Roles</Link></>;
  }
  if (!role) notFound();

  return <>
    <nav className="mb-3 text-sm text-muted-foreground" aria-label="Breadcrumb"><Link className="underline" href="/roles">Roles</Link> / {role.title} / Plan</nav>
    <div className="mb-6">
      <h1 className="flex flex-wrap items-center gap-2">Interview plan {plan && <span className="rounded-full border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground">{plan.approved ? "Approved" : "Draft"} · v{plan.version}</span>}</h1>
      <p className="text-muted-foreground">{role.title} · {role.seniority} · {role.durationSeconds / 60} minutes</p>
    </div>
    {plan ? <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="space-y-6">
        <section className="rounded-lg border border-border bg-card">
          <div className="border-b border-border p-5"><h2>Competencies and rubric</h2><p className="text-sm text-muted-foreground">Score each answer from 1 to 5 against the descriptions below.</p></div>
          {plan.competencies.map((item, index) => <details key={item.name} open={index === 0} className="border-b border-border p-4">
            <summary className="cursor-pointer font-medium">{item.name}<span className="ml-3 text-sm text-muted-foreground">Weight {item.weight}%</span></summary>
            <p className="mt-2 text-sm text-muted-foreground">{item.description}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">{(Object.keys(scores) as (keyof typeof scores)[]).map(score =>
              <div className="rounded-md border border-border p-3 text-sm" key={score}><strong>{score} · {scores[score]}</strong><p className="mt-1 wrap-break-word">{item.anchors[score]}</p></div>
            )}</div>
          </details>)}
          <p className="flex justify-between rounded-b-lg bg-muted p-4 text-sm font-medium"><span>Total weight</span><span>100%</span></p>
        </section>
        <section className="rounded-lg border border-border bg-card p-5"><h2>Topic areas</h2><ul className="mt-3 flex flex-wrap gap-2">{plan.topicAreas.map((topic, index) => <li key={index} className="rounded-full border border-border px-3 py-1 text-sm wrap-break-word">{topic}</li>)}</ul></section>
      </div>
      <aside className="space-y-4">
        <section className="rounded-lg border border-border bg-card p-5"><h2>Time per section</h2>
          <dl className="mt-3 space-y-2 text-sm">{(Object.keys(sections) as (keyof typeof sections)[]).map(section =>
            <div key={section} className="flex justify-between gap-2"><dt>{sections[section]}</dt><dd>{plan.sectionMinutes[section]} min</dd></div>
          )}<div className="flex justify-between border-t border-border pt-2 font-medium"><dt>Total</dt><dd>{role.durationSeconds / 60} min</dd></div></dl>
        </section>
        {!plan.approved && <section className="rounded-lg border border-border bg-card p-5"><h2>Before approval</h2><p className="mt-2 text-sm text-muted-foreground">Candidates only receive an interview after this plan is approved.</p></section>}
      </aside>
    </div> : <section className="rounded-lg border border-border bg-card p-6"><h2>No draft yet</h2><p className="mb-4 text-sm text-muted-foreground">Generate a draft rubric from the saved job description.</p><GenerateDraft roleId={role.id} /></section>}
  </>;
}
