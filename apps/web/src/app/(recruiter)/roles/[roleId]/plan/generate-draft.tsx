"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useOnline } from "@/components/recruiter-shell";

export function GenerateDraft({ roleId, ready, testDataOnly }: {
  roleId: string; ready: boolean; testDataOnly: boolean;
}) {
  const router = useRouter();
  const online = useOnline();
  const [pending, setPending] = useState(false);
  const [requested, setRequested] = useState(false);
  const [failure, setFailure] = useState<{ message: string; retryable: boolean }>();

  useEffect(() => {
    if (ready && requested) document.getElementById("draft-rubric-heading")?.focus();
  }, [ready, requested]);

  async function generate() {
    setPending(true);
    setFailure(undefined);
    try {
      const response = await fetch("/api/v1/roles/" + roleId + "/plans", {
        method: "POST", headers: { "Idempotency-Key": "initial-rubric:" + roleId },
      });
      if (!response.ok) {
        const { error } = await response.json();
        setFailure({ message: error.message, retryable: error.code !== "PLANNER_SETUP_REQUIRED" });
        setPending(false);
        return;
      }
      setRequested(true);
      router.refresh();
    } catch {
      setFailure({ message: "We could not generate a draft. Check your connection and try again.", retryable: true });
      setPending(false);
    }
  }

  return <>
    <p role="status" className="sr-only">{ready && requested ? "Draft ready." : !ready && pending ? "Generating draft. Please wait." : ""}</p>
    {!ready && <section className="rounded-lg border border-border bg-card p-6">
      <h2>No draft yet</h2>
      <p className="mb-4 text-sm text-muted-foreground">Generate a draft rubric from the saved job description.</p>
      {testDataOnly && <p className="mb-4 text-sm text-muted-foreground">The development planner sends the job description to Gemini. Use a sample job description.</p>}
      {failure && <p role="alert" className="mb-3 text-destructive">{failure.message}</p>}
      <Button onClick={generate} disabled={pending || !online || failure?.retryable === false}>
        {pending ? "Generating draft…" : failure?.retryable ? "Retry draft" : "Generate draft"}
      </Button>
    </section>}
  </>;
}
