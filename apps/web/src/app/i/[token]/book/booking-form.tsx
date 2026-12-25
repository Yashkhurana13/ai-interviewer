"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Calendar, ChevronsUpDown, Globe, LoaderCircle, Mail, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { dayText, offsetText, timeText, zoneText } from "@/server/core/time-zone";

type Props = { token: string; days: number; oneAtATime: boolean; recruiter: string; linkExpiresAt: string };
// Browsers still list some cities under an older name. People look for the one used today.
const renamed: Record<string, string> = { "Asia/Calcutta": "Asia/Kolkata", "Asia/Katmandu": "Asia/Kathmandu", "Asia/Rangoon": "Asia/Yangon", "Asia/Saigon": "Asia/Ho Chi Minh", "Europe/Kiev": "Europe/Kyiv", "America/Godthab": "America/Nuuk" };
const zoneName = (name: string) => renamed[name] ?? name.replaceAll("_", " ");
const dayKey = (at: Date, zone: string) => dayText(at, zone).slice(4);

// S4: free start times in the candidate's own zone. The server sends UTC instants; changing the zone
// only shows the same instants on another clock.
export function BookingForm({ token, days, oneAtATime, recruiter, linkExpiresAt }: Props) {
  const router = useRouter();
  const [browserZone, setBrowserZone] = useState(""), [zone, setZone] = useState("");
  const [starts, setStarts] = useState<string[] | null>(null), [failure, setFailure] = useState("");
  const [choosingZone, setChoosingZone] = useState(false), [day, setDay] = useState(""), [picked, setPicked] = useState("");
  const [missing, setMissing] = useState(false), [taken, setTaken] = useState<{ title: string; start: string } | null>(null);
  const [pending, setPending] = useState(false);
  // One key per time picked: sending the same choice again after a lost reply returns the same booking.
  const attempt = useRef({ start: "", key: "" }), alert = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setFailure("");
    try {
      const response = await fetch(`/api/v1/candidate/slots?token=${token}`, { cache: "no-store" }), result = await response.json();
      if (!response.ok) throw new Error(result.error.message);
      setStarts(result.data.starts);
    } catch (error) { setFailure(error instanceof TypeError || !(error instanceof Error) ? "We could not load the free times. Check your connection and try again." : error.message); }
  }, [token]);
  useEffect(() => { const found = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; setBrowserZone(found); setZone(found); void load(); }, [load]);
  useEffect(() => { if (taken) alert.current?.focus(); }, [taken]);

  const zones = useMemo(() => browserZone ? [...new Set([browserZone, "UTC", ...Intl.supportedValuesOf("timeZone")])].map(name => ({ name, label: `${zoneName(name)} (${offsetText(new Date(), name)})`, full: zoneText(new Date(), name) })) : [], [browserZone]);
  // The local days from today to the last free time, with their start times.
  const calendar = useMemo(() => {
    if (!zone || !starts?.length) return [];
    const byDay = new Map<string, Date[]>();
    for (const value of starts) { const at = new Date(value), name = dayKey(at, zone); byDay.set(name, [...(byDay.get(name) ?? []), at]); }
    const list: { key: string; weekday: string; times: Date[] }[] = [], last = dayKey(new Date(starts.at(-1)!), zone);
    for (let at = new Date(`${dayKey(new Date(), zone)}T12:00:00Z`); list.length < 100; at = new Date(at.getTime() + 86_400_000)) {
      const [weekday, name] = dayText(at, "UTC").split(" ");
      list.push({ key: name, weekday, times: byDay.get(name) ?? [] });
      if (name >= last) break;
    }
    return list;
  }, [zone, starts]);
  // The shown week follows the chosen day, so the times below always belong to a day on the page.
  const chosen = calendar.findIndex(item => item.key === day), week = Math.floor((chosen >= 0 ? chosen : calendar.findIndex(item => item.times.length)) / 7);
  const shown = calendar.slice(week * 7, week * 7 + 7), pages = Math.ceil(calendar.length / 7);
  const current = shown.find(item => item.key === day && item.times.length) ?? shown.find(item => item.times.length);
  const label = (at: Date) => { const text = timeText(at, zone); return current && current.times.filter(item => timeText(item, zone) === text).length > 1 ? `${text} ${offsetText(at, zone)}` : text; };

  function changeZone(next: string) {
    setZone(next); setChoosingZone(false);
    if (picked) setDay(dayKey(new Date(picked), next));
  }
  function showWeek(next: number) { setDay(calendar[next * 7].key); setPicked(""); setMissing(false); }

  async function book() {
    if (pending) return;
    setFailure(""); setTaken(null);
    if (!picked) { setMissing(true); document.querySelector<HTMLInputElement>("input[name=start]")?.focus(); return; }
    if (attempt.current.start !== picked) attempt.current = { start: picked, key: crypto.randomUUID() };
    setPending(true);
    try {
      const response = await fetch("/api/v1/candidate/booking", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.current.key }, body: JSON.stringify({ token, start: picked, timeZone: zone }) });
      const result = await response.json();
      if (response.ok) { router.refresh(); return; }
      if (response.status === 409) {
        // Booked already, in another tab for example: show that booking. Otherwise the time is gone.
        const me = await (await fetch(`/api/v1/candidate/me?token=${token}`, { cache: "no-store" })).json();
        if (me.data?.booking) { router.refresh(); return; }
        const message: string = result.error.message;
        await load();
        if (message.startsWith("That time")) { setTaken({ title: message.includes("someone else") ? "That time was just booked by someone else" : "That time can no longer be booked", start: picked }); setPicked(""); }
        else setFailure(message);
      } else setFailure(result.error?.message ?? "We could not book this time. Try again.");
    } catch { setFailure("We could not book this time. Check your connection, then press Book this time again."); }
    finally { setPending(false); }
  }

  const zoneCard = zone && <section key="zone" aria-label="Time zone" className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-card p-5">
    <div className="flex min-w-0 items-center gap-3"><Globe className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><div className="min-w-0"><p className="text-sm text-muted-foreground">Times are shown in</p><p className="break-words">{zoneText(new Date(), zone)} ({offsetText(new Date(), zone)})</p>{zone === browserZone && <p className="text-xs text-muted-foreground">Picked from your browser</p>}</div></div>
    <div className="grid w-full gap-2 sm:w-72"><Label htmlFor="time-zone">Change time zone</Label>
      <Dialog open={choosingZone} onOpenChange={setChoosingZone}><DialogTrigger asChild><Button id="time-zone" type="button" size="sm" variant="secondary" className="w-full justify-between" disabled={pending}><span className="truncate">{zoneName(zone)}</span><ChevronsUpDown aria-hidden="true" /></Button></DialogTrigger>
        <DialogContent><DialogTitle className="font-medium">Change time zone</DialogTitle><DialogDescription className="text-sm text-muted-foreground">Search by city, zone name or offset. This only changes the clock the times are shown on.</DialogDescription>
          <Command><CommandInput aria-label="Search time zones" placeholder="Search, for example London" /><CommandList><CommandEmpty>No time zone matches.</CommandEmpty>{zones.map(item => <CommandItem key={item.name} value={item.label} keywords={[item.full]} onSelect={() => changeZone(item.name)}>{item.label}</CommandItem>)}</CommandList></Command></DialogContent></Dialog></div>
  </section>;
  const problem = failure && <p role="alert" className="mb-4 flex items-start gap-2 text-sm text-destructive"><AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />{failure}</p>;
  const mail = <Button asChild size="sm" variant="secondary"><a href={`mailto:${recruiter}?subject=Interview%20time`}><Mail aria-hidden="true" />Email the recruiter</a></Button>;

  if (!zone || !starts) return failure ? <>{zoneCard}{problem}<Button size="sm" onClick={() => void load()}><RotateCw aria-hidden="true" />Try again</Button></>
    : <>{zoneCard}<div role="status" aria-label="Finding free times"><p className="mb-4 text-sm text-muted-foreground">Finding free times…</p>{["h-20", "h-36"].map(height => <div key={height} aria-hidden="true" className={`mb-6 rounded-lg bg-muted ${height}`} />)}</div></>;
  if (!starts.length) return <>{zoneCard}{problem}<section className="rounded-lg border border-dashed border-border p-6 sm:p-8">
    <p className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs"><Calendar size={12} aria-hidden="true" />No free times</p>
    <h2 className="mb-2 text-xl font-medium">Every interview time in the next {days} days is taken</h2>
    <p className="mb-4 text-muted-foreground">{oneAtATime && "Interviews run one at a time, so free times fill up. "}New times open each day. You can check again later, or email the recruiter to arrange a time.</p>
    <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => void load()}><RotateCw aria-hidden="true" />Check again</Button>{mail}</div></section></>;
  const at = picked ? new Date(picked) : null, expiry = new Date(linkExpiresAt);
  return <>
    {taken && <div ref={alert} tabIndex={-1} role="alert" className="mb-6 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-warning p-4 outline-none"><div className="flex min-w-0 flex-1 gap-3"><AlertCircle size={18} className="mt-1 shrink-0 text-warning" aria-hidden="true" /><div><p className="font-medium">{taken.title}</p>
      <p className="text-sm text-muted-foreground">{dayText(new Date(taken.start), zone)} at {timeText(new Date(taken.start), zone)} is no longer free. Nothing was booked for you. Pick another time below.</p></div></div>
      <Button type="button" size="sm" variant="secondary" onClick={() => { setTaken(null); void load(); }}><RotateCw aria-hidden="true" />Refresh times</Button></div>}
    {zoneCard}
  <form noValidate onSubmit={event => { event.preventDefault(); void book(); }} aria-busy={pending}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 id="day" className="font-medium">Day</h2><div className="flex gap-2">
      <Button type="button" size="sm" variant="secondary" disabled={week === 0} onClick={() => showWeek(week - 1)}>Previous week</Button><Button type="button" size="sm" variant="secondary" disabled={week >= pages - 1} onClick={() => showWeek(week + 1)}>Next week</Button></div></div>
    <div role="group" aria-labelledby="day" className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-7">{shown.map(item => { const on = item.key === current?.key;
      return <button key={item.key} type="button" aria-pressed={on} disabled={!item.times.length || pending} onClick={() => { setDay(item.key); setPicked(""); setMissing(false); }}
        className={`rounded-md border px-2.5 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? "border-primary bg-primary text-primary-foreground" : item.times.length ? "border-border hover:bg-muted" : "border-border text-muted-foreground opacity-60"}`}>
        <span className="block font-medium">{item.weekday}</span><span className="block font-mono text-xs">{item.key}</span><span className="block text-xs">{item.times.length ? `${item.times.length} free` : "No times"}</span></button>; })}</div>
    <fieldset disabled={pending} className="mb-6 min-w-0" aria-describedby={missing ? "start-error" : undefined}><legend className="mb-3 font-medium">Start time</legend>
      {!current && <p className="text-sm text-muted-foreground">No free times this week. Try another week.</p>}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">{current?.times.map(time => { const value = time.toISOString(), on = value === picked;
        return <label key={value} className={`flex h-9 cursor-pointer items-center justify-center rounded-md border px-1 text-center text-sm tabular-nums has-focus-visible:ring-2 has-focus-visible:ring-ring ${on ? "border-primary bg-primary text-primary-foreground" : missing ? "border-destructive" : "border-border hover:bg-muted"}`}>
          <input type="radio" name="start" value={value} checked={on} aria-invalid={missing || undefined} onChange={() => { setPicked(value); setMissing(false); }} className="sr-only" />{label(time)}</label>; })}</div>
      {missing && <p id="start-error" role="alert" className="mt-3 flex items-center gap-2 text-sm text-destructive"><AlertCircle size={16} aria-hidden="true" />Pick a start time first.</p>}</fieldset>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-card p-5">
      {at ? <p aria-live="polite"><span className="block">{dayText(at, zone)}, {label(at)}</span><span className="block text-sm text-muted-foreground">{zoneText(at, zone)} ({offsetText(at, zone)}) · {dayText(at, "UTC")}, {timeText(at, "UTC")} UTC</span></p> : <p aria-live="polite" className="text-muted-foreground">No time picked yet</p>}
      <Button size="sm" disabled={pending}>{pending ? <LoaderCircle className="spinner" aria-hidden="true" /> : <Calendar aria-hidden="true" />}{pending ? "Booking…" : "Book this time"}</Button></div>
    {problem}
    <p className="break-words text-sm text-muted-foreground">This link works until {dayText(expiry, zone)}, {timeText(expiry, zone)} {zoneText(expiry, zone)}. Need a time that isn&apos;t listed? Email the recruiter at <a className="underline underline-offset-4" href={`mailto:${recruiter}?subject=Interview%20time`}>{recruiter}</a>.</p>
  </form></>;
}

// Follows the confirmation email while it is on its way, and moves focus to the result of booking.
export function WatchEmail() {
  const router = useRouter();
  useEffect(() => { document.getElementById("booked")?.focus(); const timer = setInterval(() => router.refresh(), 3000); return () => clearInterval(timer); }, [router]);
  return null;
}
