"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useFieldArray, useForm, type FieldPath } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Ban, Check, LockKeyhole, Plus, Trash2 } from "lucide-react";
import { validatedPlanSchema, type DraftPlan } from "@/server/plans/draft.contract";
import type { latestPlan, planHistory } from "@/server/plans/draft.service";
import { useOnline } from "@/components/recruiter-shell";
import { Button } from "@/components/ui/button";
import { Form, FormField, FormItem, FormLabel, FormControl, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Dialog, DialogTrigger, DialogContent, DialogTitle, DialogDescription, DialogFooter, DialogClose } from "@/components/ui/dialog";

type Plan = NonNullable<Awaited<ReturnType<typeof latestPlan>>>;
type PlanField = `competencies.${number}.${"name" | "description" | "area" | "weight"}` | `competencies.${number}.anchors.${"1" | "3" | "5"}` | `sectionMinutes.${keyof DraftPlan["sectionMinutes"]}` | `topicAreas.${number}`;
const sections = { intro: "Intro", technical: "Technical", projects: "Project deep-dive", close: "Close (protected)" } as const;
const scores = { "1": "Weak", "3": "Solid", "5": "Strong" } as const;
const limits = ["Age or date of birth", "Marital status or family plans", "Health or disability", "Religion or caste", "Salary history", "Live coding (not part of round 1)"];

export function PlanEditor({ role, initial, history, requestedVersion }: {
  role: { id: string; title: string; seniority: string; durationSeconds: number };
  initial: Plan; history: Awaited<ReturnType<typeof planHistory>>; requestedVersion?: number;
}) {
  const schema = validatedPlanSchema(role.durationSeconds);
  const form = useForm<DraftPlan>({ resolver: zodResolver(schema), defaultValues: {
    competencies: initial.competencies, sectionMinutes: initial.sectionMinutes, topicAreas: initial.topicAreas,
  } });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "competencies" });
  const [saved, setSaved] = useState(initial), [versions, setVersions] = useState(history);
  const [ready, setReady] = useState(false), [pending, setPending] = useState("");
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState<{ message: string; status?: number } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const element = useRef<HTMLFormElement>(null), approveButton = useRef<HTMLButtonElement>(null);
  const online = useOnline(), dirty = form.formState.isDirty;
  const earlier = requestedVersion !== undefined;
  const plan = form.watch();
  useEffect(() => { setReady(true); }, []);
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => { if (dirty) event.preventDefault(); };
    const follow = (event: MouseEvent) => {
      if (dirty && event.target instanceof Element && event.target.closest('a[href]') && !window.confirm("Discard your unsaved plan changes?")) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener("beforeunload", leave); document.addEventListener("click", follow, true);
    return () => { window.removeEventListener("beforeunload", leave); document.removeEventListener("click", follow, true); };
  }, [dirty]);
  function focusInvalid() {
    const parsed = schema.safeParse(form.getValues());
    if (parsed.success) return;
    let name = parsed.error.issues[0].path.join(".");
    if (name === "competencies") name = "competencies.0.weight";
    if (name === "sectionMinutes") name = "sectionMinutes.technical";
    const field = element.current?.querySelector<HTMLElement>(`[name="${name}"]`);
    const details = field?.closest("details"); if (details) details.open = true;
    field?.focus();
  }
  function error(name: FieldPath<DraftPlan>) {
    return <FormField control={form.control} name={name} render={() => <FormItem className="space-y-0"><FormMessage className="mt-1 text-xs" /></FormItem>} />;
  }
  function control(name: PlanField, label: string, kind: "text" | "number" | "long" | "area" = "text") {
    return <FormField control={form.control} name={name} render={({ field }) => <FormItem className="min-w-0 space-y-1">
      <FormLabel className="block wrap-anywhere text-xs leading-normal">{label}</FormLabel>
      <FormControl>{kind === "long" ? <Textarea {...field} className="min-h-28" /> : kind === "area" ? <Select {...field} className="w-full"><option value="technical">Technical</option><option value="projects">Projects</option><option value="communication">Communication</option></Select> : <Input {...field} value={Number.isNaN(field.value) ? "" : field.value} onChange={event => field.onChange(kind === "number" ? event.target.valueAsNumber : event.target.value)} type={kind} step={kind === "number" ? 1 : undefined} className={kind === "number" ? "text-right tabular-nums" : ""} />}</FormControl>
      <FormMessage className="text-xs" />
    </FormItem>} />;
  }
  async function write(action: "save" | "approve", data?: DraftPlan) {
    if (pending || !online) return;
    setPending(action); setFailure(null); setMessage("");
    try {
      const response = await fetch(`/api/v1/roles/${role.id}/plans${action === "approve" ? "/approve" : ""}`, { method: action === "approve" ? "POST" : "PUT", headers: { "Content-Type": "application/json", ...(action === "approve" ? { "Idempotency-Key": crypto.randomUUID() } : {}) }, body: JSON.stringify({ action, version: saved.version, ...(action === "save" ? { plan: data } : {}) }) });
      const result = await response.json();
      if (!response.ok) {
        setFailure({ message: result.error.message + " Your entries are still here.", status: response.status });
        for (const [path, messages] of Object.entries(result.error.details ?? {})) form.setError(path as FieldPath<DraftPlan>, { message: (messages as string[])[0] });
        setConfirm(false); return;
      }
      const next: Plan = result.data;
      setSaved(next); form.reset({ competencies: next.competencies, sectionMinutes: next.sectionMinutes, topicAreas: next.topicAreas });
      setVersions(items => [{ version: next.version, approved: next.approved, createdAtUtc: next.createdAtUtc }, ...items.filter(item => item.version !== next.version)]);
      setConfirm(false); setMessage(action === "save" ? "Draft saved. Review this version, then approve the plan." : "Plan approved. This version stays unchanged after later edits.");
    } catch { setConfirm(false); setFailure({ message: "We could not save the plan. Check your connection and try again. Your entries are still here." }); }
    finally { setPending(""); }
  }
  function localTime(value: string) {
    if (!ready) return value.slice(0, 16).replace("T", " ") + " UTC";
    const parts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(value));
    const part = (name: string) => parts.find(item => item.type === name)?.value;
    return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
  }
  return <Form {...form}><form ref={element} noValidate onSubmit={form.handleSubmit(data => write("save", data), focusInvalid)}>
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div><h1 tabIndex={-1} className="flex flex-wrap items-center gap-2 focus-visible:outline-2 focus-visible:outline-ring">Interview plan <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-1 text-xs font-medium text-muted-foreground">{saved.approved && <Check size={12} aria-hidden="true" />}{saved.approved ? "Approved" : "Draft"} · v{saved.version}</span></h1><p className="mt-2 text-sm text-muted-foreground">{role.title} · {role.seniority} · {role.durationSeconds / 60} minutes. Edit the plan, then approve.</p></div>
      {!earlier && <div className="flex gap-2"><Button variant="secondary" size="sm" type="submit" disabled={!ready || !dirty || Boolean(pending) || !online}>{pending === "save" ? "Save in progress…" : "Save draft"}</Button>
        <Dialog open={confirm} onOpenChange={open => { if (!pending) setConfirm(open); }}><DialogTrigger asChild><Button ref={approveButton} type="button" size="sm" disabled={!ready || dirty || saved.approved || Boolean(pending) || !online}><Check aria-hidden="true" />Approve plan</Button></DialogTrigger><DialogContent aria-busy={Boolean(pending)} onCloseAutoFocus={event => { event.preventDefault(); if (approveButton.current?.disabled) element.current?.querySelector<HTMLElement>("h1")?.focus(); else approveButton.current?.focus(); }}><DialogTitle>Approve this plan?</DialogTitle><DialogDescription>Approve version {saved.version} for future interviews. Later edits create a new draft. This version and earlier interview plans stay unchanged.</DialogDescription>{pending && <p role="status">Approval in progress. Please wait.</p>}<DialogFooter><DialogClose asChild><Button type="button" variant="secondary" size="sm" disabled={Boolean(pending)}>Cancel</Button></DialogClose><Button type="button" size="sm" disabled={Boolean(pending) || !online} onClick={() => write("approve")}>Approve version {saved.version}</Button></DialogFooter></DialogContent></Dialog>
      </div>}
    </div>
    {earlier && <p className="mb-4 rounded-md border border-border bg-muted p-4">This is a saved version. To edit, <Link className="underline" href={`/roles/${role.id}/plan`}>Return to latest plan</Link>.</p>}
    {dirty && <p className="mb-4 text-sm text-muted-foreground">Unsaved changes. Save a new draft before approval. Approved versions stay unchanged.</p>}
    {failure && <p role="alert" className="mb-4 text-destructive">{failure.message} {failure.status === 401 && <Link className="underline" href="/sign-in">Return to sign-in</Link>}{failure.status === 409 && <a className="underline" href={`/roles/${role.id}/plan`}>Reload latest plan</a>}</p>}
    <p role="status" className={message ? "mb-4 text-sm" : "sr-only"}>{pending === "save" ? "Save in progress. Please wait." : message}</p>
    <noscript>Enable JavaScript to edit this plan, then reload the page.</noscript>
    <fieldset disabled={!ready || earlier || Boolean(pending)} className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_18.75rem]">
      <div className="min-w-0 space-y-6">
        <section className="rounded-lg border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border p-5"><div><h2 id="draft-rubric-heading" tabIndex={-1}>Competencies and rubric</h2><p className="mt-1 text-xs text-muted-foreground">Score each answer from 1 to 5, from what the candidate said only.</p></div><Button type="button" variant="secondary" size="sm" disabled={fields.length >= 12} onClick={() => append({ name: "New competency", description: "", area: "technical", weight: 1, anchors: { "1": "", "3": "", "5": "" } })}><Plus aria-hidden="true" />Add competency</Button></div>
          {fields.map((field, index) => <details key={field.id} open={index === 0 || field.name === "New competency"} className="border-b border-border p-5">
            {/* Not shadcn: native details gives this rubric keyboard disclosure without a new dependency. */}
            <summary className="cursor-pointer rounded-sm wrap-anywhere font-medium focus-visible:outline-2 focus-visible:outline-ring">{plan.competencies[index]?.name || "Unnamed competency"}<span className="ml-3 text-xs font-normal text-muted-foreground">Weight {plan.competencies[index]?.weight || 0}%</span></summary>
            <div className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">{control(`competencies.${index}.name`, `${plan.competencies[index]?.name || "Competency"} name`)}{control(`competencies.${index}.weight`, `${plan.competencies[index]?.name || "Competency"} weight (%)`, "number")}</div>
            <div className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">{control(`competencies.${index}.description`, `${plan.competencies[index]?.name || "Competency"} description`)}{control(`competencies.${index}.area`, `${plan.competencies[index]?.name || "Competency"} area`, "area")}</div>
            <div className="mt-4 grid gap-4 xl:grid-cols-3">{(Object.keys(scores) as (keyof typeof scores)[]).map(score => <div key={score}>{control(`competencies.${index}.anchors.${score}`, `${plan.competencies[index]?.name || "Competency"} score ${score} · ${scores[score]}`, "long")}</div>)}</div>
            <Button type="button" variant="ghost" size="sm" className="mt-2" aria-label={`Remove ${plan.competencies[index]?.name || "competency"}`} disabled={fields.length <= 3} onClick={() => remove(index)}><Trash2 aria-hidden="true" />Remove competency</Button>
          </details>)}
          <div className="rounded-b-lg bg-muted p-4 text-sm"><p className="flex justify-between font-medium"><span>Total weight</span><span className="tabular-nums">{plan.competencies.reduce((total, item) => total + (Number(item.weight) || 0), 0)}%</span></p>{error("competencies")}</div>
        </section>
        <section className="rounded-lg border border-border bg-card p-5"><h2>Topic areas</h2><p className="mt-1 text-xs text-muted-foreground">After a resume upload, Screenly builds a candidate plan from these topics, the rubric and the resume.</p><div className="mt-4 grid gap-3 sm:grid-cols-2">{plan.topicAreas.map((_, index) => <div key={index} className="flex items-end gap-1"><div className="min-w-0 flex-1">{control(`topicAreas.${index}`, `Topic ${index + 1}`)}</div><Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove topic ${index + 1}`} disabled={plan.topicAreas.length <= 1} onClick={() => form.setValue("topicAreas", plan.topicAreas.filter((_, i) => i !== index), { shouldDirty: true })}><Trash2 aria-hidden="true" /></Button></div>)}</div>{error("topicAreas")}<Button type="button" variant="ghost" size="sm" className="mt-3" disabled={plan.topicAreas.length >= 12} onClick={() => form.setValue("topicAreas", [...plan.topicAreas, ""], { shouldDirty: true })}><Plus aria-hidden="true" />Add topic</Button></section>
        <section className="rounded-lg border border-border bg-card p-5"><h2>Limits on what can be asked</h2><p className="mt-1 text-xs text-muted-foreground">The interviewer never asks these. If a candidate raises one, it moves on and does not score it.</p><ul className="mt-4 grid gap-3 text-xs sm:grid-cols-2">{limits.map(limit => <li key={limit} className="flex items-start gap-2"><Ban size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />{limit}</li>)}</ul></section>
      </div>
      <aside className="min-w-0 space-y-4">
        <section className="rounded-lg border border-border bg-card p-5"><h2>Time per section</h2><div className="mt-4 space-y-4">{(Object.keys(sections) as (keyof typeof sections)[]).map(section => <div key={section}>{control(`sectionMinutes.${section}`, `${sections[section]} minutes`, "number")}<div className="mt-2 h-1 rounded-full bg-muted" aria-hidden="true"><div className="h-1 max-w-full rounded-full bg-muted-foreground" style={{ width: `${Math.max(0, Number(plan.sectionMinutes[section]) || 0) / (role.durationSeconds / 60) * 100}%` }} /></div></div>)}</div><p className="mt-4 flex justify-between border-t border-border pt-3 text-sm font-medium"><span>Total</span><span className="tabular-nums">{Object.values(plan.sectionMinutes).reduce((total, value) => total + (Number(value) || 0), 0)} / {role.durationSeconds / 60} min</span></p>{error("sectionMinutes")}</section>
        <section className="rounded-lg border border-border bg-card p-5"><h2 className="flex items-center gap-2"><LockKeyhole size={14} aria-hidden="true" />{saved.approved ? "Approved version" : "Before approval"}</h2><p className="mt-3 text-xs text-muted-foreground">Nothing reaches candidates until approval. Each interview keeps its approved plan version, so later edits never change a past score.</p><p className="mt-3 text-xs text-muted-foreground wrap-break-word">Drafted by the AI ({saved.providerProfile} profile, {saved.plannerModel}). Edited by the owner.</p></section>
        <section className="rounded-lg border border-border bg-card p-5"><h2>Versions</h2><ul className="mt-3 space-y-3 text-xs">{versions.map(item => <li key={item.version}><Link className="block rounded-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring" aria-current={item.version === saved.version ? "page" : undefined} href={`/roles/${role.id}/plan?version=${item.version}`}>Version {item.version} · {item.approved ? "Approved" : "Draft"}</Link><time className="mt-1 block font-mono text-muted-foreground" dateTime={item.createdAtUtc}>{localTime(item.createdAtUtc)}</time></li>)}</ul><p className="mt-3 text-xs text-muted-foreground">Times use your time zone.</p></section>
      </aside>
    </fieldset>
  </form></Form>;
}
