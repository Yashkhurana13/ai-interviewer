"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, FileText, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function ResumeForm({ token, uploaded, booked }: { token: string; uploaded: boolean; booked: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>(), [saved, setSaved] = useState(uploaded);
  const [pending, setPending] = useState(false), [failure, setFailure] = useState("");
  const [offline, setOffline] = useState(false), [dragging, setDragging] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update(); window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  async function upload(selected: File) {
    if (pending || saved) return;
    setFile(selected); setFailure("");
    if (selected.size > 10 * 1024 * 1024) { setFailure("Choose a PDF that is 10 MB or smaller."); return; }
    if (!navigator.onLine) { setOffline(true); return; }
    setPending(true);
    try {
      const response = await fetch(`/api/v1/candidate/resume?${new URLSearchParams({ token })}`, { method: "POST", headers: { "Content-Type": "application/pdf" }, body: selected });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error.message);
      setSaved(true); setFile(undefined);
    } catch (error) {
      setFailure(error instanceof TypeError ? "We could not upload your resume. Check your connection and try again." : error instanceof Error ? error.message : "We could not upload your resume. Choose your PDF and try again.");
    } finally { setPending(false); }
  }
  return <div>
    {/* Not shadcn: a file drop target uses the native file input and shared shadcn button. */}
    <div aria-busy={pending} onDragOver={event => { event.preventDefault(); if (!pending && !saved) setDragging(true); }} onDragLeave={() => setDragging(false)}
      onDrop={event => { event.preventDefault(); setDragging(false); if (event.dataTransfer.files.length !== 1) { setFailure("Choose one PDF resume at a time."); return; } void upload(event.dataTransfer.files[0]); }}
      className={`grid min-h-[264px] justify-items-center content-center gap-3 rounded-lg border-2 border-dashed px-6 py-8 text-center ${dragging ? "border-accent bg-accent-soft" : "border-border bg-card"}`}>
      {saved ? <><Check className="size-7 text-success" aria-hidden="true" /><p role="status">Your resume is uploaded.</p><p className="text-sm text-muted-foreground">{booked ? "Continue to see when your interview starts." : "You can continue to check your devices."}</p></>
        : <><span className="mb-1 grid size-11 place-items-center rounded-lg bg-muted"><Upload className="size-[18px]" aria-hidden="true" /></span><p className="font-medium">Drag your resume here</p><p id="resume-help" className="text-sm text-muted-foreground">PDF only, up to 10 MB. Use a PDF with selectable text.</p>
          <Input ref={input} id="resume-pdf" type="file" accept=".pdf,application/pdf" aria-label="Resume PDF" aria-describedby="resume-help" aria-invalid={Boolean(failure)} className="sr-only" tabIndex={-1} disabled={pending || offline} onChange={event => { const selected = event.target.files?.[0]; if (selected) void upload(selected); event.target.value = ""; }} />
          <Button type="button" variant="secondary" size="sm" disabled={pending || offline} onClick={() => input.current?.click()}><FileText aria-hidden="true" />Choose PDF</Button>
          {pending && <p role="status" className="text-sm text-muted-foreground">Checking and uploading your resume…</p>}</>}
    </div>
    {(failure || offline) && <div className="mt-4"><p role="alert" className="text-sm text-destructive">{offline ? "You are offline. Connect to the internet to continue." : failure}</p>
      {file && !offline && <Button type="button" variant="secondary" className="mt-3" disabled={pending} onClick={() => void upload(file)}>Try upload again</Button>}
      <a href={`/i/${token}`} className="mt-3 block text-sm underline underline-offset-4">Review consent</a></div>}
    <div className="mt-6 flex items-center justify-between gap-4"><Button asChild variant="ghost" size="sm"><a href={`/i/${token}${booked ? "?review=1" : ""}`}>Back</a></Button>
      {saved && !offline ? <Button asChild size="sm"><a href={`/i/${token}/${booked ? "wait" : "check"}`}>Continue<ArrowRight aria-hidden="true" /></a></Button> : <Button type="button" size="sm" disabled>Continue<ArrowRight aria-hidden="true" /></Button>}</div>
    <noscript>Enable JavaScript to upload your resume.</noscript>
  </div>;
}
