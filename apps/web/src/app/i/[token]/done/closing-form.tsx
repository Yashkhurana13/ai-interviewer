"use client";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Trash2 } from "lucide-react";
import { closingRating, type ClosingRating } from "@/server/candidates/candidate.contract";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormMessage } from "@/components/ui/form";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

type Props = { token: string; sessionId: string; contact: string; retentionDays: number; deleteAfter: string; rating: number | null; deletionRequested: boolean; missed: boolean };
const card = "mt-6 rounded-lg border border-border bg-card px-6 py-5";
const labels: Record<number, string> = { 1: "1 Not at all", 5: "5 Very natural" };

export function ClosingForm({ token, sessionId, contact, retentionDays, deleteAfter, rating: saved, deletionRequested, missed }: Props) {
  const form = useForm<ClosingRating>({ resolver: zodResolver(closingRating), defaultValues: { rating: saved ?? undefined } });
  const [sent, setSent] = useState(saved !== null), [requested, setRequested] = useState(deletionRequested);
  const [confirm, setConfirm] = useState(false), [pending, setPending] = useState(""), [failure, setFailure] = useState({ part: "", message: "" });

  const kept = missed ? "consent and resume" : "recording, transcript and resume";

  async function send(part: "rate" | "delete", body: Record<string, unknown>, done: () => void) {
    setPending(part); setFailure({ part: "", message: "" });
    try {
      const response = await fetch("/api/v1/candidate/closing", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: part, token, sessionId, ...body }) });
      if (!response.ok) throw new Error((await response.json()).error.message);
      done();
    } catch (error) {
      setFailure({ part, message: error instanceof TypeError || !(error instanceof Error) ? "Check your connection and try again." : error.message });
    } finally { setPending(""); }
  }

  return <>
    <section aria-labelledby="data-title" className={card}>
      <h2 id="data-title" className="mb-3 font-medium">Your data</h2>
      <p>We keep your {kept} for {retentionDays} days, until {deleteAfter}, then delete them. Questions about your data:{" "}
        <a className="underline underline-offset-4" href={`mailto:${contact}?subject=Interview%20data`}>{contact}</a>.</p>
      {requested ? <p role="status" className="mt-4 text-success">We have your deletion request. A person at Screenly will delete your data and cannot undo it.</p>
        : confirm ? <div className="mt-4">
          <p className="mb-3">Ask us to delete your {kept}? This cannot be undone{missed ? "." : ", and your interview cannot be reviewed afterwards."}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" disabled={pending === "delete"} onClick={() => void send("delete", {}, () => setRequested(true))}>Yes, request deletion</Button>
            <Button variant="ghost" size="sm" disabled={pending === "delete"} onClick={() => setConfirm(false)}>Keep my data</Button>
          </div>
        </div>
        : <Button variant="secondary" size="sm" className="mt-4" onClick={() => setConfirm(true)}><Trash2 aria-hidden="true" />Request deletion of my data</Button>}
      {failure.part === "delete" && <p role="alert" className="mt-3 text-destructive">{failure.message}</p>}
    </section>
    {!missed && <Form {...form}><form noValidate className={card} onSubmit={form.handleSubmit(({ rating }) => send("rate", { rating }, () => setSent(true)))}>
      <FormField control={form.control} name="rating" render={({ field }) => <FormItem>
        <p id="rating-title" className="mb-3 font-medium">How natural did the conversation feel? <span className="font-normal text-muted-foreground">Optional, never affects your score</span></p>
        <FormControl>
          <RadioGroup aria-labelledby="rating-title" value={field.value ? String(field.value) : ""} disabled={pending === "rate"}
            onValueChange={value => { field.onChange(Number(value)); setSent(false); }}>
            {[1, 2, 3, 4, 5].map(value => <Label key={value} htmlFor={`rating-${value}`} className="flex h-9 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm font-medium has-[[data-state=checked]]:border-accent has-[[data-state=checked]]:bg-accent-soft">
              <RadioGroupItem id={`rating-${value}`} value={String(value)} />{labels[value] ?? value}
            </Label>)}
          </RadioGroup>
        </FormControl>
        <FormMessage role="alert" />
      </FormItem>} />
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={pending === "rate"}>Send feedback</Button>
        {sent && <p role="status" className="text-sm text-success">Thank you. Your feedback is saved.</p>}
        {failure.part === "rate" && <p role="alert" className="text-sm text-destructive">{failure.message}</p>}
      </div>
    </form></Form>}
  </>;
}
