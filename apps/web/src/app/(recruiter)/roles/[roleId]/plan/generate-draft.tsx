"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useOnline } from "@/components/recruiter-shell";

export function GenerateDraft({ roleId }: { roleId: string }) {
  const router = useRouter();
  const online = useOnline();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");

  async function generate() {
    setPending(true);
    setFailure("");
    try {
      const response = await fetch("/api/v1/roles/" + roleId + "/plans", { method: "POST" });
      if (!response.ok) {
        const result = await response.json();
        setFailure(result.error.message);
        setPending(false);
        return;
      }
      router.refresh();
    } catch {
      setFailure("We could not generate a draft. Check your connection and try again.");
      setPending(false);
    }
  }

  return <>
    {failure && <p role="alert" className="mb-3 text-destructive">{failure}</p>}
    <Button onClick={generate} disabled={pending || !online}>{pending ? "Generating draft…" : failure ? "Retry draft" : "Generate draft"}</Button>
    <span role="status" className="sr-only">{pending ? "Generating draft. Please wait." : ""}</span>
  </>;
}
