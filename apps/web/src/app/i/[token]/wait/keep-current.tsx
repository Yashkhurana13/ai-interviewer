"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { WifiOff } from "lucide-react";
import { waitState } from "@/server/scheduling/wait";

// Asks for the page again whenever the time says something other than what it shows, so Start unlocks
// by itself. The server's clock decides; here only the time since its answer is counted, so changing the
// computer's clock does nothing. `asking`: the plan is still being built, so ask every few seconds.
export function KeepCurrent({ startAt, endAt, serverNow, shown, asking }: { startAt: string; endAt: string; serverNow: string; shown: string; asking: boolean }) {
  const router = useRouter(), [online, setOnline] = useState(true);
  useEffect(() => {
    const answered = performance.now();
    let tried = answered;
    // Offline, a refresh would end on the browser's own error page and this warning would be gone.
    const ask = () => { if (!navigator.onLine) return; tried = performance.now(); router.refresh(); };
    const timer = setInterval(() => {
      const now = performance.now();
      const { phase, minutes } = waitState(new Date(startAt), new Date(endAt), new Date(Date.parse(serverNow) + now - answered));
      if ((asking || `${phase}:${minutes}` !== shown) && now - tried >= (asking ? 5000 : 1000)) ask();
    }, 1000);
    // The count can stand still while a laptop sleeps, so coming back always asks the server.
    const back = () => { if (document.visibilityState === "visible") ask(); };
    const reconnected = () => { setOnline(true); ask(); }, lost = () => setOnline(false);
    document.addEventListener("visibilitychange", back); window.addEventListener("focus", back);
    window.addEventListener("online", reconnected); window.addEventListener("offline", lost);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back); window.removeEventListener("focus", back);
      window.removeEventListener("online", reconnected); window.removeEventListener("offline", lost);
    };
  }, [router, startAt, endAt, serverNow, shown, asking]);
  return online ? null : <p role="alert" className="mb-6 flex items-start gap-2 text-destructive"><WifiOff className="mt-1 size-4 shrink-0" aria-hidden="true" />You are offline. Reconnect to the internet: until then this page cannot unlock Start or open the interview.</p>;
}
