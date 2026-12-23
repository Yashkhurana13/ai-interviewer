"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, Check, Copy, Link as LinkIcon, Plus } from "lucide-react";
import { candidateInput, type CandidateInput, type IssuedInvitation } from "@/server/candidates/candidate.contract";
import { useOnline, LocalTime } from "@/components/recruiter-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Form, FormField, FormItem, FormLabel, FormControl, FormMessage } from "@/components/ui/form";
import { Sheet, SheetTrigger, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";

function useInvitation(path: string, initialOpen = false) {
  const router = useRouter(), online = useOnline();
  const [open, setOpen] = useState(initialOpen), [pending, setPending] = useState(false);
  const [issued, setIssued] = useState<IssuedInvitation | null>(null), [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  async function create(body: unknown) {
    if (pending || !online) return;
    setPending(true); setError("");
    try {
      const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok || !result.success) { setError(result.error?.message ?? "We could not create the link. Try again."); return; }
      setIssued(result.data);
    } catch { setError("We could not create the link. Check your connection, then reload the list before trying again."); }
    finally { setPending(false); }
  }
  function changeOpen(value: boolean) {
    if (pending) return;
    setOpen(value);
    // Refresh only after the owner closes the one-time link; its row may leave this view.
    if (!value && issued) router.refresh();
    if (value) { setIssued(null); setError(""); setFeedback(""); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(issued!.url); setFeedback("Link copied."); }
    catch { setFeedback("Copy was blocked. Select the invite link and copy it with your keyboard."); }
  }
  return { open, pending, issued, error, feedback, online, create, changeOpen, copy };
}

function InvitationPanel({ state, title, description, trigger, children, onOpenChange = state.changeOpen }: {
  state: ReturnType<typeof useInvitation>; title: string; description: string; trigger: ReactNode; children: ReactNode;
  onOpenChange?: (open: boolean) => void;
}) {
  const link = useRef<HTMLInputElement>(null);
  useEffect(() => { if (state.issued) link.current?.focus(); }, [state.issued]);
  return <Sheet open={state.open} onOpenChange={onOpenChange}>
    <SheetTrigger asChild>{trigger}</SheetTrigger>
    <SheetContent side="right" closeLabel="Close invite" className="w-[440px] overflow-y-auto p-6" aria-busy={state.pending}
      onEscapeKeyDown={event => { if (state.pending) event.preventDefault(); }} onPointerDownOutside={event => { if (state.pending) event.preventDefault(); }}>
      <SheetTitle className="pr-7 text-xl font-medium">{state.issued ? "Invite link created" : title}</SheetTitle>
      <SheetDescription className="mt-1 break-words text-muted-foreground">{description}</SheetDescription>
      {state.issued ? <div className="mt-6 space-y-4">
        <div className="space-y-2"><Label htmlFor="invite-link">Invite link</Label><Input ref={link} id="invite-link" value={state.issued.url} readOnly onFocus={event => event.currentTarget.select()} /></div>
        <p className="text-xs text-muted-foreground">Expires <span className="inline-block max-w-full overflow-x-auto align-bottom"><LocalTime value={state.issued.expiresAtUtc} /></span></p>
        <Button size="sm" onClick={state.copy}><Copy aria-hidden="true" />Copy link</Button>
        {state.feedback && <p role="status" className="flex items-start gap-2 text-sm"><Check size={16} className="mt-0.5 shrink-0" aria-hidden="true" />{state.feedback}</p>}
        <p className="text-sm text-muted-foreground">Share this link with this volunteer only. Copy it before closing this panel. You can create a new link from the candidate list.</p>
        <Button size="sm" variant="secondary" onClick={() => onOpenChange(false)}>Done</Button>
      </div> : <>
        {children}
        {state.pending && <p role="status" className="mt-4">Creating the invite link. Please wait.</p>}
        {state.error && <p role="alert" className="mt-4 flex items-start gap-2 text-destructive"><AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />{state.error}</p>}
      </>}
    </SheetContent>
  </Sheet>;
}

export function InviteCandidate({ roleId, description, disabled, initialOpen = false }: { roleId: string; description: string; disabled: boolean; initialOpen?: boolean }) {
  const state = useInvitation(`/api/v1/roles/${roleId}/candidates`, initialOpen && !disabled);
  const form = useForm<CandidateInput>({ resolver: zodResolver(candidateInput), defaultValues: { name: "", email: "" } });
  const dirty = form.formState.isDirty && !state.issued;
  useEffect(() => {
    if (!state.open || !dirty) return;
    const leave = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", leave); return () => window.removeEventListener("beforeunload", leave);
  }, [state.open, dirty]);
  function changeOpen(open: boolean) {
    if (state.pending || (!open && dirty && !window.confirm("Discard these candidate details?"))) return;
    if (open) form.reset(); state.changeOpen(open);
  }
  return <InvitationPanel state={state} title="Invite a candidate" description={description} onOpenChange={changeOpen}
    trigger={<Button size="sm" disabled={disabled || !state.online}><Plus aria-hidden="true" />Invite candidate</Button>}>
    <Form {...form}><form noValidate className="mt-6 space-y-4" onSubmit={form.handleSubmit(state.create)}>
      <FormField control={form.control} name="name" render={({ field }) => <FormItem><FormLabel>Name</FormLabel><FormControl><Input {...field} autoComplete="name" maxLength={200} disabled={state.pending} /></FormControl><FormMessage /></FormItem>} />
      <FormField control={form.control} name="email" render={({ field }) => <FormItem><FormLabel>Email</FormLabel><FormControl><Input {...field} type="email" autoComplete="email" maxLength={254} disabled={state.pending} /></FormControl><FormMessage /></FormItem>} />
      <div className="space-y-2"><Label htmlFor="invite-expiry">Link expiry</Label><Input id="invite-expiry" readOnly value="7 days after creation" /></div>
      <p className="text-xs text-muted-foreground">The link is for this volunteer only. They can rejoin an admitted interview until its end time. A new link cancels an unused link; after an interview, it starts a new attempt.</p>
      <div className="flex flex-wrap justify-end gap-2 pt-2"><Button type="button" variant="secondary" size="sm" disabled={state.pending} onClick={() => changeOpen(false)}>Cancel</Button><Button size="sm" disabled={disabled || state.pending || !state.online}><LinkIcon aria-hidden="true" />Create invite link</Button></div>
    </form></Form>
  </InvitationPanel>;
}

export function NewLink({ roleId, candidate, disabled }: { roleId: string; candidate: { id: string; name: string }; disabled: boolean }) {
  const state = useInvitation(`/api/v1/roles/${roleId}/candidates/${candidate.id}/invitations`);
  return <InvitationPanel state={state} title="Create a new link" description={candidate.name}
    trigger={<Button size="sm" variant="secondary" disabled={disabled || !state.online} aria-label={`New link for ${candidate.name}`}><LinkIcon aria-hidden="true" />New link</Button>}>
    <div className="mt-6 space-y-4"><p>This cancels {candidate.name}’s unused link. After an interview, it starts a new attempt. Earlier interviews stay available.</p><p className="text-muted-foreground">The new link expires after 7 days.</p>
      <div className="flex flex-wrap justify-end gap-2"><Button size="sm" variant="secondary" disabled={state.pending} onClick={() => state.changeOpen(false)}>Cancel</Button><Button size="sm" disabled={disabled || state.pending || !state.online} onClick={() => state.create({})}>Create new link</Button></div>
    </div>
  </InvitationPanel>;
}
