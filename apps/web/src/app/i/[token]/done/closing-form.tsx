"use client";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = { token: string; sessionId: string; contact: string; retentionDays: number; deleteAfter: string; rating: number | null; deletionRequested: boolean };
const card = "mt-6 rounded-lg border border-border bg-card px-6 py-5";
const labels: Record<number, string> = { 1: "1 Not at all", 5: "5 Very natural" };

export function ClosingForm({ token, sessionId, contact, retentionDays, deleteAfter, rating: saved, deletionRequested }: Props) {
  const [rating, setRating] = useState(saved), [sent, setSent] = useState(saved !== null), [requested, setRequested] = useState(deletionRequested);
  const [confirm, setConfirm] = useState(false), [pending, setPending] = useState(""), [failure, setFailure] = useState({ part: "", message: "" });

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
      <p>We keep your recording, transcript and resume for {retentionDays} days, until {deleteAfter}, then delete them. Questions about your data:{" "}
        <a className="underline underline-offset-4" href={`mailto:${contact}?subject=Interview%20data`}>{contact}</a>.</p>
      {requested ? <p role="status" className="mt-4 text-success">We have your deletion request. A person at Screenly will delete your data and cannot undo it.</p>
        : confirm ? <div className="mt-4">
          <p className="mb-3">Ask us to delete your recording, transcript and resume? This cannot be undone, and your interview cannot be reviewed afterwards.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" disabled={pending === "delete"} onClick={() => void send("delete", {}, () => setRequested(true))}>Yes, request deletion</Button>
            <Button variant="ghost" size="sm" disabled={pending === "delete"} onClick={() => setConfirm(false)}>Keep my data</Button>
          </div>
        </div>
        : <Button variant="secondary" size="sm" className="mt-4" onClick={() => setConfirm(true)}><Trash2 aria-hidden="true" />Request deletion of my data</Button>}
      {failure.part === "delete" && <p role="alert" className="mt-3 text-destructive">{failure.message}</p>}
    </section>
    <form className={card} onSubmit={event => { event.preventDefault(); if (rating !== null) void send("rate", { rating }, () => setSent(true)); else setFailure({ part: "rate", message: "Choose a number from 1 to 5 first." }); }}>
      <fieldset>
        <legend className="mb-3 font-medium">How natural did the conversation feel? <span className="font-normal text-muted-foreground">Optional, never affects your score</span></legend>
        <div className="flex flex-wrap gap-2">
          {[1, 2, 3, 4, 5].map(value => <label key={value} className="flex h-9 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm font-medium has-checked:border-accent has-checked:bg-accent-soft has-focus-visible:ring-2 has-focus-visible:ring-ring">
            <input type="radio" name="rating" value={value} checked={rating === value} onChange={() => { setRating(value); setSent(false); }} className="accent-[var(--accent)]" />
            {labels[value] ?? value}
          </label>)}
        </div>
      </fieldset>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={pending === "rate"}>Send feedback</Button>
        {sent && <p role="status" className="text-sm text-success">Thank you. Your feedback is saved.</p>}
        {failure.part === "rate" && <p role="alert" className="text-sm text-destructive">{failure.message}</p>}
      </div>
    </form>
  </>;
}
