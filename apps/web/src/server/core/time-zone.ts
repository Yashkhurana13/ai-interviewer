import { z } from "zod";

// A named IANA zone, such as Asia/Kolkata. A bare offset like +05:30 is refused: it knows no clock changes.
export const ianaZone = z.string().max(64).refine(zone => {
  if (!/^[A-Za-z]/.test(zone)) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; } catch { return false; }
}, "Use an IANA time zone such as Asia/Kolkata.");

// "Thu 2026-12-10" and "15:00" on the wall clock of a zone.
const part = (at: Date, timeZone: string, options: Intl.DateTimeFormatOptions, locale = "en-GB") => new Intl.DateTimeFormat(locale, { timeZone, ...options }).format(at);
export const dayText = (at: Date, timeZone: string) => `${part(at, timeZone, { weekday: "short" })} ${part(at, timeZone, { dateStyle: "short" }, "sv-SE")}`;
export const timeText = (at: Date, timeZone: string) => part(at, timeZone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const named = (at: Date, timeZone: string, timeZoneName: "long" | "longOffset") => new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName }).formatToParts(at).find(item => item.type === "timeZoneName")?.value ?? timeZone;
export const zoneText = (at: Date, timeZone: string) => named(at, timeZone, "long");
// "UTC+05:30". The offset at that instant, so it is right on both sides of a clock change.
export const offsetText = (at: Date, timeZone: string) => named(at, timeZone, "longOffset").replace("GMT", "UTC");
// "Thu 2026-12-10, 15:00–15:15". The end has its own date after midnight, and both ends have their
// offset when the clocks change in between.
export function rangeText(start: Date, end: Date, timeZone: string) {
  const day = dayText(start, timeZone), endDay = dayText(end, timeZone), changed = offsetText(start, timeZone) !== offsetText(end, timeZone);
  const time = (at: Date) => `${timeText(at, timeZone)}${changed ? ` ${offsetText(at, timeZone)}` : ""}`;
  return `${day}, ${time(start)}–${endDay === day ? "" : `${endDay}, `}${time(end)}`;
}
