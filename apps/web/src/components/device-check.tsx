"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Camera, Check, Globe, Mic, Monitor, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";

type Practice = "idle" | "speaking" | "heard" | "done";

export function DeviceCheck({ token, candidateName }: { token: string; candidateName: string }) {
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const media = useRef<{ stream: MediaStream; audio: AudioContext; timer: ReturnType<typeof setInterval> } | null>(null);
  const generation = useRef(0);
  const [supported, setSupported] = useState(false), [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false), [ready, setReady] = useState(false), [attempted, setAttempted] = useState(false);
  const [error, setError] = useState(""), [consentNeeded, setConsentNeeded] = useState(false);
  const [level, setLevel] = useState(0), [micHeard, setMicHeard] = useState(false);
  const [played, setPlayed] = useState(false), [playing, setPlaying] = useState(false), [heard, setHeard] = useState(false);
  const [practice, setPractice] = useState<Practice>("idle");
  const [labels, setLabels] = useState({ camera: "Permission needed", microphone: "Permission needed" });
  const initials = candidateName.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("");

  function release() {
    generation.current++;
    const current = media.current;
    media.current = null;
    if (current) {
      clearInterval(current.timer);
      current.stream.getTracks().forEach(track => track.stop());
      void current.audio.close().catch(() => {});
    }
    if (video.current) video.current.srcObject = null;
  }
  function reset() {
    release(); setReady(false); setLevel(0); setMicHeard(false);
    setPlayed(false); setPlaying(false); setHeard(false); setPractice("idle"); setBusy(false);
  }
  async function permission() {
    const response = await fetch(`/api/v1/candidate/consent?token=${encodeURIComponent(token)}`, { cache: "no-store", signal: AbortSignal.timeout(10000) })
      .catch(() => { throw new Error("We could not check your permission. Check your connection and try again."); });
    if (!response.ok) {
      if (response.status === 400 || response.status === 403) {
        setConsentNeeded(true);
        throw new Error("Review consent before using your camera or microphone. If your link has expired, ask for a new one.");
      }
      throw new Error("We could not check your permission. Check your connection and try again.");
    }
    setConsentNeeded(false);
  }
  useEffect(() => {
    setSupported(/Chrome\//.test(navigator.userAgent) && !/OPR\/|Android|Mobile/.test(navigator.userAgent) && !!navigator.mediaDevices?.getUserMedia && !!window.AudioContext);
    setOnline(navigator.onLine);
    const offline = () => { reset(); setOnline(false); };
    const reconnect = () => setOnline(true);
    const recheck = () => { if (media.current) void permission().catch(failure => { reset(); setError(failure instanceof Error ? failure.message : "Check your connection and try again."); }); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) reset(); };
    window.addEventListener("offline", offline);
    window.addEventListener("online", reconnect);
    window.addEventListener("pagehide", release);
    window.addEventListener("pageshow", restore);
    window.addEventListener("focus", recheck);
    return () => {
      window.removeEventListener("offline", offline); window.removeEventListener("online", reconnect);
      window.removeEventListener("pagehide", release); window.removeEventListener("pageshow", restore);
      window.removeEventListener("focus", recheck); release();
    };
  }, [token]);

  async function allowDevices() {
    reset(); setError(""); setBusy(true); setAttempted(true);
    const run = generation.current;
    let stream: MediaStream | undefined, audio: AudioContext | undefined;
    try {
      await permission();
      if (run !== generation.current) return;
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      if (run !== generation.current) { stream.getTracks().forEach(track => track.stop()); return; }
      audio = new AudioContext();
      await audio.resume();
      if (run !== generation.current) { stream.getTracks().forEach(track => track.stop()); await audio.close(); return; }
      const analyser = audio.createAnalyser();
      analyser.fftSize = 256;
      audio.createMediaStreamSource(stream).connect(analyser); // Never connect the microphone to speakers.
      const samples = new Uint8Array(analyser.fftSize);
      const timer = setInterval(() => {
        analyser.getByteTimeDomainData(samples);
        const peak = Math.max(...samples.map(sample => Math.abs(sample - 128)));
        setLevel(Math.min(100, peak * 4));
        if (peak > 3) {
          setMicHeard(true);
          setPractice(previous => previous === "speaking" ? "heard" : previous);
        }
      }, 120);
      media.current = { stream, audio, timer };
      for (const track of stream.getTracks()) track.addEventListener("ended", () => {
        if (media.current?.stream === stream) { reset(); setError("A device disconnected. Reconnect it, then try devices again."); }
      }, { once: true });
      setLabels({ camera: stream.getVideoTracks()[0]?.label || "Camera", microphone: stream.getAudioTracks()[0]?.label || "Microphone" });
      if (video.current) { video.current.srcObject = stream; await video.current.play(); }
      if (run === generation.current) setReady(true);
    } catch (failure) {
      stream?.getTracks().forEach(track => track.stop());
      if (audio && audio.state !== "closed") void audio.close().catch(() => {});
      if (run !== generation.current) return;
      reset();
      const name = failure instanceof DOMException ? failure.name : "";
      setError(name === "NotAllowedError" ? "Allow camera and microphone in your browser site settings, then try devices again."
        : name === "NotFoundError" ? "Connect a camera and microphone, then try devices again."
        : name === "NotReadableError" ? "Close other apps using your camera or microphone, then try devices again."
        : failure instanceof Error && !name ? failure.message : "We could not use your devices. Check their connection and browser permissions, then try devices again.");
    } finally { if (run === generation.current) setBusy(false); }
  }
  async function playSound() {
    const current = media.current;
    if (!current || playing) return;
    setPlaying(true); setPlayed(false); setHeard(false);
    try {
      await current.audio.resume();
      const tone = current.audio.createOscillator(), gain = current.audio.createGain();
      gain.gain.setValueAtTime(0.12, current.audio.currentTime);
      tone.frequency.value = 440;
      tone.connect(gain).connect(current.audio.destination);
      tone.onended = () => { tone.disconnect(); gain.disconnect(); if (media.current === current) { setPlaying(false); setPlayed(true); } };
      tone.start(); tone.stop(current.audio.currentTime + 0.6);
    } catch { reset(); setError("We could not play the sound. Check your output device and volume, then try devices again."); }
  }
  async function beginPractice() {
    setBusy(true); setError("");
    const run = generation.current;
    try { await permission(); if (run === generation.current && media.current) setPractice("speaking"); }
    catch (failure) { if (run === generation.current) { reset(); setError(failure instanceof Error ? failure.message : "Check your connection and try again."); } }
    finally { if (run === generation.current) setBusy(false); }
  }
  async function startInterview() {
    setBusy(true); setError("");
    const run = generation.current;
    try { await permission(); if (run === generation.current && media.current) { reset(); router.push(`/i/${token}/room`); } }
    catch (failure) { if (run === generation.current) { reset(); setError(failure instanceof Error ? failure.message : "Check your connection and try again."); } }
    finally { if (run === generation.current) setBusy(false); }
  }
  const canStart = ready && micHeard && heard && practice === "done" && online && supported && !busy;
  return <>
    {(!online || error) && <div role="alert" className="mb-6 flex items-start gap-2 text-destructive"><AlertCircle className="mt-1 size-4 shrink-0" aria-hidden="true" /><div>{!online ? "You are offline. Reconnect to the internet, then try devices again." : error}{consentNeeded && <Link className="ml-2 underline underline-offset-4" href={`/i/${token}`}>Review consent</Link>}</div></div>}
    <div className="grid gap-6 md:grid-cols-2">
      <div className="min-w-0">
        {/* Not shadcn: shadcn has no camera preview or live audio meter; these show local media only. */}
        <div className="relative grid aspect-video place-items-center overflow-hidden rounded-lg border border-border bg-muted">
          {!ready && <span className="text-4xl font-medium text-muted-foreground" aria-label="Your initials">{initials}</span>}
          <video ref={video} muted playsInline aria-label="Your camera preview" className={`absolute inset-0 size-full object-cover ${ready ? "" : "invisible"}`} />
          <p className="absolute bottom-3 rounded-md bg-background px-2 py-1 text-xs text-foreground">Your camera · only you see this preview</p>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-md border border-border px-4 py-4">
          <Mic className="size-4" aria-hidden="true" /><span className="text-sm">Mic level</span>
          <div role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={level} className="flex min-w-16 flex-1 gap-1">
            {Array.from({ length: 20 }, (_, index) => <span key={index} aria-hidden="true" className={`h-2 flex-1 rounded-sm ${index * 5 < level ? "bg-accent" : "bg-muted"}`} />)}
          </div>
        </div>
        <p role="status" className="mt-2 text-sm text-muted-foreground">{micHeard ? "Microphone is picking up sound" : ready ? "Speak to check the microphone level." : "Your devices are off until you allow them."}</p>
      </div>
      <div className="min-w-0 rounded-lg border border-border bg-card">
        <div className="divide-y divide-border">
          {[
            { icon: Camera, title: "Camera", detail: labels.camera, ok: ready },
            { icon: Mic, title: "Microphone", detail: labels.microphone, ok: ready && micHeard },
            { icon: Globe, title: "Connection", detail: online ? "Connected to the internet" : "Reconnect to the internet", ok: online },
            { icon: Monitor, title: "Browser", detail: supported ? "Chrome or Edge · supported" : "Use recent desktop Chrome or Edge", ok: supported },
          ].map(({ icon: Icon, title, detail, ok }) => <div key={title} className="flex items-start gap-3 px-4 py-4">
            <Icon className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><div className="min-w-0 flex-1"><h2 className="font-medium">{title}</h2><p className="break-words text-sm text-muted-foreground">{detail}</p></div><span className={`flex shrink-0 items-center gap-1 text-sm ${ok ? "text-success" : "text-muted-foreground"}`}>{ok && <Check className="size-4" aria-hidden="true" />}{ok ? "Ready" : "Check"}</span>
          </div>)}
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3">
          <Volume2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><h2 className="font-medium">Speakers</h2><div className="flex flex-1 flex-wrap justify-end gap-2"><Button variant="secondary" size="sm" disabled={!ready || busy || playing} onClick={playSound}>{playing ? "Playing sound…" : "Play test sound"}</Button><Button variant="ghost" size="sm" disabled={!played || busy || heard} onClick={() => setHeard(true)}>{heard ? "Sound confirmed" : "I heard it"}</Button></div>
        </div>
      </div>
    </div>
    {!ready && <div className="mt-4 flex flex-wrap items-center gap-3"><Button disabled={busy || !online || !supported || consentNeeded} onClick={allowDevices}>{busy ? "Checking devices…" : attempted ? "Try devices again" : "Allow camera and microphone"}</Button><p className="text-sm text-muted-foreground">If a device is wrong, choose it in your browser site settings.</p></div>}
    <section aria-labelledby="practice-title" className="mt-6 rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-center gap-3"><h2 id="practice-title" className="text-lg font-medium">Practice question</h2><span className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">Not scored, not kept</span></div>
      <p className="mt-3">Tell us your name and what you are studying.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {practice === "speaking" || practice === "heard" ? <Button variant="secondary" disabled={practice !== "heard" || busy} onClick={() => setPractice("done")}>Finish practice</Button> : <Button variant="secondary" disabled={!ready || !micHeard || busy || !online} onClick={beginPractice}>{practice === "done" ? "Try practice again" : "Answer out loud"}</Button>}
        <p role="status" className="text-sm text-muted-foreground">{practice === "done" ? "Practice complete. Your answer was not recorded or sent." : practice === "speaking" || practice === "heard" ? "Speak now. Watch the microphone level, then finish when you are ready." : "Try as many times as you like. Nothing here affects your score."}</p>
      </div>
    </section>
    <div className="mt-6 flex items-center justify-between gap-4"><Button variant="ghost" asChild><Link href={`/i/${token}/resume`} onClick={reset}>Back</Link></Button><Button disabled={!canStart} onClick={startInterview}>{busy && ready ? "Checking permission…" : "Start interview"}</Button></div>
    <p className="mt-3 text-right text-sm text-muted-foreground">{canStart ? "Your devices are ready. The interview starts on the next screen." : "Check your devices, confirm the sound and finish practice to continue."}</p>
  </>;
}
