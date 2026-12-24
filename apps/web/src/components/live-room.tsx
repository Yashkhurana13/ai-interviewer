"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ConnectionQuality, DisconnectReason, type LocalVideoTrack, Room, RoomEvent, Track } from "livekit-client";
import { AlertCircle, AudioLines, Check, Info, Mic, MicOff, Pause, PhoneOff, Repeat2, Volume2, Wifi, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

const sections = [["intro", "Intro"], ["technical", "Technical"], ["projects", "Project deep-dive"], ["close", "Close"]] as const;
type Pass = { sessionId: string; url: string; roomToken: string; endAtUtc: string; serverNowUtc: string;
  durationSeconds: number; sectionMinutes: Record<(typeof sections)[number][0], number> };
type Phase = "joining" | "preparing" | "live" | "dropped" | "elsewhere" | "leaving" | "leave-failed" | "left" | "over" | "failed";
type Connection = "connected" | "good" | "weak" | "lost" | "reconnecting";

const connectionText: Record<Connection, string> = { connected: "Connected", good: "Connection good", weak: "Connection weak", lost: "Connection lost", reconnecting: "Reconnecting…" };
const agentText: Record<string, string> = { initializing: "Getting ready", listening: "Listening", thinking: "Thinking", speaking: "Speaking" };
// Two columns on a phone, where a label may take two lines.
const control = "h-auto min-h-11 whitespace-normal px-2 sm:px-4";
const clockText = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const pause = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));
// The interviewer closes the room at the end. This only stops a room that nobody closed.
const overrunMilliseconds = 30_000;
// A weak connection first gets a smaller picture. If it stays weak this long, the video stops.
const weakVideoMilliseconds = 10_000;
const smallVideo = { width: { ideal: 320 }, height: { ideal: 180 }, frameRate: { max: 15 } };

class RequestError extends Error {
  constructor(message: string, public status: number) { super(message); }
}
async function request(body: Record<string, string>) {
  const response = await fetch("/api/v1/candidate/session", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) })
    .catch(() => { throw new RequestError("We could not reach the server. Check your connection and try again.", 0); });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.success) throw new RequestError(result?.error?.message ?? "We could not open your interview. Try again.", response.status);
  return result.data;
}

// Consent can be withdrawn on another screen. No device opens, and no call goes on, without it.
const withdrawn = (error: unknown) => error instanceof RequestError && (error.status === 400 || error.status === 403);
async function checkConsent(token: string) {
  const response = await fetch(`/api/v1/candidate/consent?token=${encodeURIComponent(token)}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) })
    .catch(() => null);
  if (response?.ok) return;
  if (response?.status === 400 || response?.status === 403) throw new RequestError("Review consent before you continue the interview.", response.status);
  throw new RequestError("We could not check your permission. Check your connection and try again.", 0);
}
// One prompt for both devices; a missing camera must not stop a spoken interview.
async function openDevices() {
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  try { return await navigator.mediaDevices.getUserMedia({ audio, video: true }); }
  catch { return navigator.mediaDevices.getUserMedia({ audio }); }
}
function deviceError(name: string) {
  if (name === "NotAllowedError") return "Allow your microphone in your browser site settings, then try again.";
  if (name === "NotFoundError") return "Connect a microphone, then try again.";
  if (name === "NotReadableError") return "Close other apps that use your microphone, then try again.";
  return "We could not use your microphone. Check it and your browser permissions, then try again.";
}

export function LiveRoom({ token, candidateName, contact }: { token: string; candidateName: string; contact: string }) {
  const room = useRef<Room | null>(null), media = useRef<MediaStream | null>(null);
  const attempt = useRef(0), sessionId = useRef("");
  const weakTimer = useRef<ReturnType<typeof setTimeout>>(undefined), fullVideo = useRef<MediaTrackConstraints | null>(null);
  // A stop that did not reach the server survives a reload, so the devices stay off.
  const leaving = `leaving:${token}`;
  const video = useRef<HTMLVideoElement>(null), speakers = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("joining"), [message, setMessage] = useState(""), [consentNeeded, setConsentNeeded] = useState(false);
  const [clock, setClock] = useState<{ endAt: number; offset: number; duration: number; minutes: Pass["sectionMinutes"] } | null>(null);
  const [elapsed, setElapsed] = useState(0), [connection, setConnection] = useState<Connection>("connected");
  const [agent, setAgent] = useState<{ state: string } | null>(null), [caption, setCaption] = useState("");
  const [muted, setMuted] = useState(false), [camera, setCamera] = useState<"on" | "missing" | "dropped">("on"), [soundBlocked, setSoundBlocked] = useState(false);
  const [notice, setNotice] = useState(""), [online, setOnline] = useState(true), [confirm, setConfirm] = useState(false);
  const [header, setHeader] = useState<HTMLElement | null>(null);
  const initials = candidateName.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("");

  function stopDevices() {
    media.current?.getTracks().forEach(track => track.stop());
    media.current = null;
  }
  // Leaves the room and ignores anything still in flight from it.
  function release() {
    attempt.current++;
    const current = room.current;
    room.current = null;
    clearTimeout(weakTimer.current); weakTimer.current = undefined; fullVideo.current = null;
    stopDevices();
    speakers.current?.replaceChildren();
    void current?.disconnect(false);
  }

  function fail(error: unknown) {
    release();
    setClock(null); setConfirm(false);
    if (error instanceof RequestError && error.status === 410) { setPhase("over"); return; }
    setConsentNeeded(withdrawn(error));
    setMessage(error instanceof RequestError ? error.message : "We could not connect to the interview room. Check your connection and try again.");
    setPhase("failed");
  }

  // Constitution: reduce video quality, then continue with audio only.
  function adaptVideo(current: Room, weak: boolean) {
    const track = current.localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
    if (!weak) {
      clearTimeout(weakTimer.current); weakTimer.current = undefined;
      if (track && fullVideo.current) void track.mediaStreamTrack.applyConstraints(fullVideo.current).catch(() => {});
      fullVideo.current = null;
      return;
    }
    if (!track || weakTimer.current) return;
    const { width, height, frameRate } = track.mediaStreamTrack.getSettings();
    fullVideo.current = { width, height, frameRate };
    void track.mediaStreamTrack.applyConstraints(smallVideo).catch(() => {});
    weakTimer.current = setTimeout(() => {
      media.current?.removeTrack(track.mediaStreamTrack);
      setCamera("dropped");
      // Stopping the track turns the camera off even if the server is slow to hear of it.
      void current.localParticipant.unpublishTrack(track, true).catch(() => track.stop());
    }, weakVideoMilliseconds);
  }

  // The room was closed for us. Say why if it was because consent was withdrawn.
  async function closed() {
    const run = attempt.current;
    setPhase("leaving"); setClock(null);
    try { await checkConsent(token); }
    catch (error) { if (run === attempt.current && withdrawn(error)) { fail(error); return; } }
    if (run === attempt.current) setPhase("over");
  }

  function connectionQuality(current: Room, quality: ConnectionQuality) {
    if (quality === ConnectionQuality.Unknown) return setConnection("connected");
    const weak = quality === ConnectionQuality.Poor || quality === ConnectionQuality.Lost;
    setConnection(quality === ConnectionQuality.Poor ? "weak" : weak ? "lost" : "good");
    adaptVideo(current, weak);
  }

  async function join() {
    release();
    const run = attempt.current, stale = () => run !== attempt.current;
    setPhase("joining"); setMessage(""); setConsentNeeded(false); setClock(null); setAgent(null);
    setCaption(""); setMuted(false); setNotice(""); setSoundBlocked(false); setConnection("connected");
    try { await checkConsent(token); }
    catch (error) { if (!stale()) fail(error); return; }
    if (stale()) return;
    let stream: MediaStream;
    try {
      // The microphone comes first: the interview clock starts only when the candidate can be heard.
      stream = await openDevices();
    } catch (error) {
      if (!stale()) { setMessage(deviceError(error instanceof DOMException ? error.name : "")); setPhase("failed"); }
      return;
    }
    if (stale()) { stream.getTracks().forEach(track => track.stop()); return; }
    media.current = stream;
    setCamera(stream.getVideoTracks().length > 0 ? "on" : "missing");
    try {
      let pass: Pass;
      for (let tries = 0; ; tries++) {
        try { pass = await request({ action: "join", token }); break; }
        catch (error) {
          // 503: the plan is still being built. Try again for about two minutes.
          if (!(error instanceof RequestError && error.status === 503) || tries >= 40) throw error;
          if (stale()) return;
          setMessage(error.message); setPhase("preparing");
          await pause(3000);
        }
        if (stale()) return;
      }
      if (stale()) return;
      // Measured on arrival: the time it takes to connect must not slow the clock.
      const offset = Date.parse(pass.serverNowUtc) - Date.now();
      sessionId.current = pass.sessionId;
      let joined = false;
      const next = new Room({ dynacast: true, stopLocalTrackOnUnpublish: false });
      room.current = next;
      const interviewer = () => {
        const found = [...next.remoteParticipants.values()].find(participant => participant.isAgent);
        setAgent(found ? { state: found.attributes["lk.agent.state"] ?? "" } : null);
      };
      next.on(RoomEvent.ParticipantConnected, interviewer).on(RoomEvent.ParticipantDisconnected, interviewer)
        .on(RoomEvent.ParticipantAttributesChanged, interviewer)
        .on(RoomEvent.TrackSubscribed, track => { if (track.kind === Track.Kind.Audio) speakers.current?.append(track.attach()); })
        .on(RoomEvent.TrackUnsubscribed, track => { track.detach().forEach(element => element.remove()); })
        .on(RoomEvent.AudioPlaybackStatusChanged, () => setSoundBlocked(!next.canPlaybackAudio))
        // A dropped signal alone has its own event; neither kind can send the candidate's requests.
        .on(RoomEvent.SignalReconnecting, () => setConnection("reconnecting"))
        .on(RoomEvent.Reconnecting, () => setConnection("reconnecting"))
        .on(RoomEvent.Reconnected, () => { setConnection("connected"); interviewer(); })
        .on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
          if (participant.isLocal) connectionQuality(next, quality);
        })
        .on(RoomEvent.Disconnected, reason => {
          // A first connection that fails is not a drop: connect() below reports it with its error.
          if (stale() || !joined) return;
          release(); setConfirm(false);
          if (reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.PARTICIPANT_REMOVED) void closed();
          else setPhase(reason === DisconnectReason.DUPLICATE_IDENTITY ? "elsewhere" : "dropped");
        });
      // Captions are the interviewer's own words only.
      next.registerTextStreamHandler("lk.transcription", async (reader, { identity }) => {
        if (!next.getParticipantByIdentity(identity)?.isAgent) return;
        let text = "";
        for await (const chunk of reader) { if (stale()) return; text += chunk; setCaption(text); }
      });
      await next.connect(pass.url, pass.roomToken);
      if (stale()) return;
      joined = true;
      for (const track of stream.getTracks()) {
        await next.localParticipant.publishTrack(track, { source: track.kind === "audio" ? Track.Source.Microphone : Track.Source.Camera });
        if (stale()) return;
      }
      // Quality is reported only when it changes: a report from before the camera was published counts now.
      if (next.localParticipant.connectionQuality !== ConnectionQuality.Unknown) connectionQuality(next, next.localParticipant.connectionQuality);
      interviewer();
      setSoundBlocked(!next.canPlaybackAudio);
      setClock({ endAt: Date.parse(pass.endAtUtc), offset, duration: pass.durationSeconds, minutes: pass.sectionMinutes });
      setPhase("live");
    } catch (error) {
      if (!stale()) fail(error);
    }
  }

  async function end() {
    setConfirm(false);
    // Devices go off at once, whatever happens to the request.
    stopDevices();
    attempt.current++;
    setPhase("leaving"); setClock(null);
    sessionStorage.setItem(leaving, sessionId.current);
    try {
      await request({ action: "leave", token, sessionId: sessionId.current });
      sessionStorage.removeItem(leaving);
      release(); setPhase("left");
    } catch (error) {
      release();
      setMessage(error instanceof Error ? error.message : "Check your connection and try again.");
      setPhase("leave-failed");
    }
  }

  async function toggleMute() {
    const microphone = room.current?.localParticipant.getTrackPublication(Track.Source.Microphone);
    if (!microphone) return;
    await (muted ? microphone.unmute() : microphone.mute());
    setMuted(!muted); setNotice("");
  }
  // The interviewer listens for these on the "interview.control" topic.
  async function signal(type: "repeat" | "moment") {
    setNotice("");
    try {
      await room.current?.localParticipant.publishData(new TextEncoder().encode(JSON.stringify({ type })), { reliable: true, topic: "interview.control" });
      setNotice(type === "repeat" ? "You asked for the question again." : "You asked for a moment. Take your time.");
    } catch { setNotice("The interviewer did not get your request. Try again."); }
  }

  useEffect(() => {
    setHeader(document.getElementById("candidate-header-status"));
    setOnline(navigator.onLine);
    const offline = () => setOnline(false), reconnect = () => setOnline(true);
    const hide = () => release();
    const show = (event: PageTransitionEvent) => { if (event.persisted) setPhase("dropped"); };
    // Checked while in the room. Capture stops on a refusal, and also when permission cannot be
    // confirmed twice in a row: one blip does not end a call, silence about consent does.
    const recheck = async () => {
      const current = room.current;
      for (let tries = 0; current && current === room.current; tries++) {
        try { return await checkConsent(token); }
        catch (error) {
          if (current !== room.current) return;
          if (withdrawn(error) || tries > 0) return fail(error);
          await pause(3000);
        }
      }
    };
    const consent = setInterval(() => void recheck(), 15_000);
    window.addEventListener("offline", offline); window.addEventListener("online", reconnect);
    window.addEventListener("pagehide", hide); window.addEventListener("pageshow", show);
    window.addEventListener("focus", recheck);
    const unfinished = sessionStorage.getItem(leaving);
    if (unfinished) { sessionId.current = unfinished; void end(); }
    else void join();
    return () => {
      window.removeEventListener("offline", offline); window.removeEventListener("online", reconnect);
      window.removeEventListener("pagehide", hide); window.removeEventListener("pageshow", show);
      window.removeEventListener("focus", recheck);
      clearInterval(consent);
      release();
    };
  }, [token]);

  useEffect(() => {
    if (!clock) return;
    const tick = () => {
      const left = clock.endAt - (Date.now() + clock.offset);
      setElapsed(Math.min(clock.duration, Math.max(0, clock.duration - left / 1000)));
      if (left < -overrunMilliseconds) { release(); setClock(null); setConfirm(false); setPhase("over"); }
    };
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [clock]);

  useEffect(() => {
    if (phase !== "live" || !video.current || !media.current) return;
    video.current.srcObject = media.current;
    void video.current.play().catch(() => {});
  }, [phase, camera]);

  const offlineAlert = !online && <p role="alert" className="mb-4 flex items-center gap-2 text-destructive"><WifiOff className="size-4 shrink-0" aria-hidden="true" />You are offline. Reconnect to the internet. The interview clock keeps running.</p>;
  // The closing screen says what happens next and takes a deletion request.
  const next = <><Link className="mt-4 inline-block text-accent underline underline-offset-4" href={`/i/${token}/done`}>See what happens next and your data choices</Link>
    <p className="mt-3 text-muted-foreground">To ask about your data or have it deleted, write to <a className="underline underline-offset-4" href={`mailto:${contact}?subject=Interview%20data`}>{contact}</a>.</p></>;

  const waiting = phase !== "live" && <main className="mx-auto max-w-[760px] px-6 py-12">
    {offlineAlert}
    {(phase === "joining" || phase === "preparing" || phase === "leaving") && <>
      <h1>{phase === "leaving" ? "Ending your interview" : "Joining your interview"}</h1>
      <p role="status" className="text-muted-foreground">{phase === "preparing" ? message : phase === "leaving" ? "Your camera and microphone are off." : "Joining your interview room… Your browser may ask to use your microphone and camera."}</p>
    </>}
    {(phase === "failed" || phase === "leave-failed") && <>
      <h1>{phase === "failed" ? "You are not in the interview yet" : "We could not end your interview"}</h1>
      <p role="alert" className="mb-4 flex items-start gap-2 text-destructive"><AlertCircle className="mt-1 size-4 shrink-0" aria-hidden="true" />{message}</p>
      <div className="flex flex-wrap items-center gap-4">
        <Button onClick={phase === "failed" ? () => void join() : () => void end()}>Try again</Button>
        {consentNeeded && <Link className="text-accent underline underline-offset-4" href={`/i/${token}`}>Review consent</Link>}
      </div>
    </>}
    {phase === "dropped" && <><h1>You are disconnected</h1><p className="mb-4 text-muted-foreground">The interview clock keeps running. Rejoin to continue the same interview.</p><Button onClick={() => void join()}>Rejoin</Button></>}
    {phase === "elsewhere" && <><h1>This interview is open in another tab</h1><p className="mb-4 text-muted-foreground">Only one tab can be in the interview. Your camera and microphone are off here.</p><Button variant="secondary" onClick={() => void join()}>Use this tab</Button></>}
    {phase === "left" && <><h1>You ended the interview</h1><p className="text-muted-foreground">Thank you. Your camera and microphone are off.</p>{next}</>}
    {phase === "over" && <><h1>This interview has ended</h1><p className="text-muted-foreground">Thank you for your time. Your camera and microphone are off.</p>{next}</>}
  </main>;

  const reachable = !!agent && connection !== "reconnecting" && connection !== "lost";
  const duration = clock?.duration ?? 0;
  let sectionStart = 0;
  const live = phase === "live" && <>
    <h1 className="sr-only">Live interview</h1>
    {header && createPortal(<>
      <p role="timer" aria-label="Interview time" className="font-mono text-sm"><span>{clockText(elapsed)}</span><span className="text-muted-foreground"> / {clockText(duration)}</span></p>
      <p className={`flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-xs font-medium ${connection === "good" || connection === "connected" ? "text-success" : connection === "lost" ? "text-destructive" : "text-warning"}`}>
        {connection === "lost" ? <WifiOff className="size-3" aria-hidden="true" /> : <Wifi className="size-3" aria-hidden="true" />}{connectionText[connection]}
      </p>
    </>, header)}
    <nav aria-label="Interview sections" className="border-b border-border px-4 py-3">
      {/* Not shadcn: shadcn has no segmented section progress with timed parts. */}
      <ol className="mx-auto grid max-w-[900px] grid-cols-4 gap-2 text-xs sm:text-sm">
        {clock && sections.map(([key, label]) => {
          const from = sectionStart, length = clock.minutes[key] * 60;
          sectionStart += length;
          const done = elapsed >= sectionStart, now = !done && elapsed >= from;
          return <li key={key} aria-current={now ? "step" : undefined} className={`min-w-0 ${now ? "font-medium text-accent" : "text-muted-foreground"}`}>
            <span className="mb-1.5 block h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true"><span className="block h-full bg-accent" style={{ width: `${Math.min(100, Math.max(0, (elapsed - from) / length * 100))}%` }} /></span>
            <span className="flex flex-wrap items-center gap-x-1">{done && <Check className="size-3.5" aria-hidden="true" />}<span>{label}{done ? " · done" : now ? " · now" : ""}</span></span>
          </li>;
        })}
      </ol>
    </nav>
    <main className="mx-auto flex w-full max-w-[900px] flex-col items-center px-4 pt-8 pb-4 text-center">
      {offlineAlert}
      {camera !== "on" && <p role={camera === "dropped" ? "alert" : undefined} className="mb-4 text-sm text-warning">{camera === "missing" ? "Your camera is not available." : "Your connection is weak, so your video is off."} The interview continues with audio only.</p>}
      {soundBlocked && <Button className="mb-4" onClick={() => void room.current?.startAudio()}><Volume2 aria-hidden="true" />Turn on sound</Button>}
      <div className={`grid size-44 place-items-center rounded-full border sm:size-52 ${agent?.state === "speaking" ? "border-accent" : "border-border"}`} aria-hidden="true">
        <div className={`grid size-32 place-items-center rounded-full border sm:size-40 ${agent ? "border-accent" : "border-border"}`}>
          <div className={`grid size-24 place-items-center rounded-full border ${agent ? "border-accent bg-accent-soft text-accent" : "border-border bg-muted text-muted-foreground"}`}><AudioLines className="size-10" /></div>
        </div>
      </div>
      <p className="mt-5 text-lg font-medium">Interviewer <span className="font-normal text-muted-foreground">· AI</span></p>
      <p role="status" className={agent ? "text-sm text-accent" : "text-sm text-muted-foreground"}>{agent ? agentText[agent.state] ?? "In the room" : "Waiting for the interviewer to join"}</p>
      <section aria-labelledby="question-title" className="mt-6 w-full max-w-[720px] rounded-lg border border-border bg-card px-5 py-4 text-left">
        <h2 id="question-title" className="text-xs font-normal text-muted-foreground">Current question</h2>
        <p aria-live="polite" className={caption ? "mt-1 break-words text-lg" : "mt-1 text-muted-foreground"}>{caption || "The question appears here when the interviewer speaks."}</p>
      </section>
      <p className="mt-5 flex items-start gap-2 text-sm text-muted-foreground"><Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />You can interrupt any time. Short sounds like “mm-hm” won’t cut it off.</p>
      {/* Not shadcn: shadcn has no camera preview. This shows local media only. */}
      <div className="relative mt-6 grid aspect-video w-48 place-items-center self-end overflow-hidden rounded-lg border border-border bg-muted">
        <span className="grid size-12 place-items-center rounded-full bg-background font-medium" aria-label="Your initials">{initials}</span>
        {camera === "on" && <video ref={video} muted playsInline autoPlay aria-label="Your camera" className="absolute inset-0 size-full object-cover" />}
        <span className="absolute bottom-2 left-2 rounded-md bg-background px-2 py-0.5 text-xs">You</span>
      </div>
      <div role="group" aria-label="Interview controls" className="sticky bottom-3 mt-5 grid w-full grid-cols-2 gap-2 rounded-lg border border-border bg-card p-2 shadow-lg sm:flex sm:w-auto sm:flex-wrap sm:justify-center">
        {/* Inside the toolbar so that it cannot be hidden behind it on a short screen. */}
        <p role="status" className="col-span-2 text-sm text-muted-foreground empty:-mb-2 sm:basis-full">{notice || (muted ? "Your microphone is muted." : "")}</p>
        <Button variant="secondary" className={control} onClick={() => void toggleMute()}>{muted ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}{muted ? "Unmute" : "Mute"}</Button>
        <Button variant="secondary" className={control} disabled={!reachable} onClick={() => void signal("repeat")}><Repeat2 aria-hidden="true" />Repeat the question</Button>
        <Button variant="secondary" className={control} disabled={!reachable} onClick={() => void signal("moment")}><Pause aria-hidden="true" />I need a moment</Button>
        <Dialog open={confirm} onOpenChange={setConfirm}>
          <DialogTrigger asChild><Button variant="secondary" className={`${control} text-destructive`}><PhoneOff aria-hidden="true" />End interview</Button></DialogTrigger>
          <DialogContent>
            <DialogTitle>End the interview?</DialogTitle>
            <DialogDescription>You cannot join this interview again after you end it. You need a new link for another try.</DialogDescription>
            <DialogFooter className="gap-2">
              <DialogClose asChild><Button variant="secondary">Keep going</Button></DialogClose>
              <Button className="bg-destructive text-background" onClick={() => void end()}>End interview</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </main>
  </>;
  // The speakers stay mounted: the interviewer's audio can arrive while this browser is still joining.
  return <>{waiting}{live}<div ref={speakers} /></>;
}
