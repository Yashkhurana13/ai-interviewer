"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight } from "lucide-react";
import { roleInput } from "@/server/roles/contracts";
import { useOnline } from "@/components/recruiter-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export function RoleForm() {
  const router = useRouter(), form = useRef<HTMLFormElement>(null);
  const online = useOnline();
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false), [dirty, setDirty] = useState(false);
  const [failure, setFailure] = useState("");
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  useEffect(() => { setReady(true); }, []);
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => { if (dirty && !pending) event.preventDefault(); };
    window.addEventListener("beforeunload", leave); return () => window.removeEventListener("beforeunload", leave);
  }, [dirty, pending]);
  function cancel() { if (!dirty || window.confirm("Discard this unsaved role?")) router.push("/roles"); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending || !online) return;
    const data = new FormData(event.currentTarget);
    const parsed = roleInput.safeParse({ title: data.get("title"), seniority: data.get("seniority"), location: data.get("location"), durationSeconds: Number(data.get("durationSeconds")), jobDescription: data.get("jobDescription") });
    setFailure("");
    if (!parsed.success) {
      const fields = parsed.error.flatten().fieldErrors; setErrors(fields);
      const first = Object.keys(fields)[0]; form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus(); return;
    }
    setErrors({}); setPending(true);
    try {
      const response = await fetch("/api/v1/roles", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.data) });
      const result = await response.json();
      if (!response.ok) { setFailure(result.error.message); setErrors(result.error.details ?? {}); setPending(false); return; }
      setDirty(false); router.push("/roles?created=1"); router.refresh();
    } catch { setFailure("We could not save this role. Check your connection and try again. Your entries are still here."); setPending(false); }
  }
  function hint(name: string) { return errors[name] ? { "aria-invalid": true as const, "aria-describedby": `${name}-error` } : {}; }
  function error(name: string) { return errors[name] && <p id={`${name}-error`} className="mt-1 text-xs text-destructive">{errors[name]?.[0]}</p>; }
  return <form ref={form} noValidate onSubmit={submit} onChange={() => setDirty(true)} className="max-w-[720px] rounded-lg border border-border bg-card p-6">
    {failure && <p role="alert" tabIndex={-1} className="mb-4 flex items-start gap-2 text-destructive"><AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />{failure}</p>}
    <noscript><p className="mb-4">Enable JavaScript to create a role, then reload this page.</p></noscript>
    <fieldset disabled={!ready || pending} className="min-w-0 space-y-4">
      <div><label htmlFor="title" className="mb-1.5 block font-medium">Title</label><Input id="title" name="title" placeholder="e.g. Backend Engineer" maxLength={200} {...hint("title")} />{error("title")}</div>
      <div className="grid gap-4 sm:grid-cols-2"><div><label htmlFor="seniority" className="mb-1.5 block font-medium">Seniority</label><Select id="seniority" name="seniority" defaultValue="SDE 1" className="w-full"><option>SDE 1</option><option>SDE 2</option><option>SDE 3</option></Select></div><div><label htmlFor="location" className="mb-1.5 block font-medium">Location <span className="font-normal text-muted-foreground">(optional)</span></label><Input id="location" name="location" maxLength={200} placeholder="e.g. Bengaluru / Remote" {...hint("location")} />{error("location")}</div></div>
      <fieldset><legend className="mb-1.5 font-medium">Interview length</legend><div className="grid gap-2">{[[2700, "45 minutes · standard", "Intro, technical, project deep-dive and close."], [900, "15 minutes · demo mode", "Same sections, shorter. For volunteers trying the product."]].map(([value, label, note]) => <label key={value} className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-3 has-checked:border-ring has-checked:bg-accent-soft"><Input type="radio" name="durationSeconds" value={value} defaultChecked={value === 2700} className="mt-1 size-4 shrink-0 accent-(--accent)" /><span><span className="block">{label}</span><span className="text-xs text-muted-foreground">{note}</span></span></label>)}</div></fieldset>
      <div><label htmlFor="jobDescription" className="mb-1.5 block font-medium">Job description</label><Textarea id="jobDescription" name="jobDescription" maxLength={10000} placeholder="Paste the responsibilities, requirements and skills for this role…" className="min-h-[300px]" aria-describedby={errors.jobDescription ? "jobDescription-error job-description-hint" : "job-description-hint"} aria-invalid={Boolean(errors.jobDescription)} />{error("jobDescription")}<p id="job-description-hint" className="mt-2 text-xs text-muted-foreground">Plain text, up to 10,000 characters. Do not include candidate names, age or personal details.</p></div>
    </fieldset>
    <div className="mt-6 flex justify-end gap-2"><Button type="button" variant="secondary" size="sm" onClick={cancel} disabled={!ready || pending}>Cancel</Button><Button type="submit" size="sm" disabled={!ready || pending || !online}>{pending ? "Saving role…" : "Create role"}<ArrowRight aria-hidden="true" /></Button></div>
    <p role="status" className="sr-only">{!ready ? "Loading role form. Please wait." : pending ? "Saving role. Please wait." : ""}</p>
  </form>;
}
