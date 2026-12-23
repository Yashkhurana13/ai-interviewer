"use client";
import { useEffect, useState } from "react";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { Disclosure } from "@/server/providers/disclosures";

type Props = { token: string; disclosure: Disclosure; expiresAtUtc: string; sessionId?: string; accepted: boolean };
export function ConsentForm({ token, disclosure, expiresAtUtc, sessionId: initialSession, accepted }: Props) {
  const [recording, setRecording] = useState(false), [processing, setProcessing] = useState(false);
  const [pending, setPending] = useState(false), [failure, setFailure] = useState("");
  const [sessionId, setSessionId] = useState(initialSession), [saved, setSaved] = useState(accepted), [refused, setRefused] = useState(false);
  const [offline, setOffline] = useState(false), [expiry, setExpiry] = useState("");
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update(); window.addEventListener("online", update); window.addEventListener("offline", update);
    const date = new Date(expiresAtUtc), pad = (value: number) => String(value).padStart(2, "0");
    setExpiry(`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, [expiresAtUtc]);
  async function send(body: unknown) {
    const response = await fetch("/api/v1/candidate/consent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error.message);
    return result.data;
  }
  async function submit(action: "accept" | "refuse") {
    setFailure("");
    if (action === "accept" && (!recording || !processing)) {
      setFailure("Tick both boxes to agree and continue.");
      document.getElementById(recording ? "processing" : "recording")?.focus(); return;
    }
    setPending(true);
    try {
      let id = sessionId;
      if (action === "accept" && !id) {
        const opened = await send({ action: "open", token });
        id = opened.sessionId; setSessionId(id);
        if (opened.disclosure.version !== disclosure.version) throw new Error("The provider notice has changed. Reload this page, read it and tick both boxes again.");
      }
      if (id) await send(action === "accept" ? { action, token, sessionId: id, version: disclosure.version, recording, processing } : { action, token, sessionId: id });
      setSaved(action === "accept"); setRefused(action === "refuse");
      if (action === "refuse") { setRecording(false); setProcessing(false); }
    } catch (error) {
      setFailure(error instanceof TypeError ? "We could not save your choice. Check your connection and try again." : error instanceof Error ? error.message : "We could not save your choice. Reload this page and try again.");
    } finally { setPending(false); }
  }
  return <form noValidate onSubmit={event => { event.preventDefault(); if (!pending && !offline) void submit("accept"); }}>
    {!refused && !saved && <fieldset disabled={pending} className="mb-6 grid gap-4 rounded-lg border border-border bg-card p-6">
      <legend className="sr-only">Your consent</legend>
      <label htmlFor="recording" className="flex cursor-pointer items-start gap-3"><Checkbox id="recording" checked={recording} onCheckedChange={value => setRecording(value === true)} className="mt-1" aria-describedby="consent-help" />I agree to be recorded (audio, video and transcript).</label>
      <label htmlFor="processing" className="flex cursor-pointer items-start gap-3"><Checkbox id="processing" checked={processing} onCheckedChange={value => setProcessing(value === true)} className="mt-1" aria-describedby="consent-help" />I am a volunteer and I agree to this use of my data, including by the services named above.</label>
    </fieldset>}
    {(offline || failure) && <p role="alert" className="mb-4 text-sm text-destructive">{offline ? "You are offline. Connect to the internet to continue." : failure}</p>}
    {pending && <p role="status" className="mb-4 text-sm text-muted-foreground">Saving your choice…</p>}
    {saved ? <div className="grid justify-items-start gap-4"><p role="status">Your consent is saved. You can continue to resume upload.</p><Button asChild><a href={`/i/${token}/resume`}>Continue to resume<ArrowRight aria-hidden="true" /></a></Button><Button type="button" variant="ghost" disabled={pending || offline} onClick={() => void submit("refuse")}>I do not agree</Button></div>
      : refused ? <div className="grid justify-items-start gap-4"><p role="status">You did not agree. Nothing was recorded and no devices were opened. You can close this tab or review consent again.</p><Button type="button" variant="secondary" onClick={() => setRefused(false)}>Review consent</Button></div>
      : <>
        <div className="flex flex-wrap items-center justify-between gap-4"><p className="text-sm text-muted-foreground">This link expires <time dateTime={expiresAtUtc} className="tabular-nums">{expiry || "at the time shown in your invitation"}</time>.</p>
          <Button type="submit" disabled={pending || offline} aria-disabled={!recording || !processing || pending || offline} className={!recording || !processing ? "opacity-50" : undefined}>{pending ? <LoaderCircle className="spinner" aria-hidden="true" /> : null}Agree and continue<ArrowRight aria-hidden="true" /></Button></div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><Button type="button" variant="ghost" disabled={pending || offline} onClick={() => void submit("refuse")}>I do not agree</Button><p id="consent-help" className="text-sm text-muted-foreground">Tick both boxes to continue.</p></div>
      </>}
    <noscript>Enable JavaScript to save your consent. No devices are opened on this page.</noscript>
  </form>;
}
