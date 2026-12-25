"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { waitState } from "@/server/scheduling/wait";

// Asks for the page again whenever the clock says something other than what it shows, so Start unlocks
// by itself. The server's clock decides, not the computer's. A failed try is made again.
export function KeepCurrent({ startAt, endAt, serverNow, shown }: { startAt: string; endAt: string; serverNow: string; shown: string }) {
  const router = useRouter();
  useEffect(() => {
    const offset = Date.parse(serverNow) - Date.now();
    let tried = 0;
    const check = () => {
      const { phase, minutes } = waitState(new Date(startAt), new Date(endAt), new Date(Date.now() + offset));
      if (`${phase}:${minutes}` === shown || Date.now() - tried < 5000) return;
      tried = Date.now(); router.refresh();
    };
    const timer = setInterval(check, 1000);
    // A laptop that slept, or a tab in the background, catches up when it is looked at again.
    document.addEventListener("visibilitychange", check);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", check); };
  }, [router, startAt, endAt, serverNow, shown]);
  return null;
}
