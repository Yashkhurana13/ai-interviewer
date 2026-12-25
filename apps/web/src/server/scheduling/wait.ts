// Where a booked interview stands on the clock. The page and the browser both use this, so they agree.
// `minutes` is until the start, then until the end.
export function waitState(start: Date, end: Date, now: Date) {
  const until = (at: Date) => Math.ceil((at.getTime() - now.getTime()) / 60_000);
  if (now >= end) return { phase: "over" as const, minutes: 0, ago: 0 };
  if (now < start) return { phase: "locked" as const, minutes: until(start), ago: 0 };
  const ago = Math.floor((now.getTime() - start.getTime()) / 60_000);
  return { phase: ago < 1 ? "unlocked" as const : "late" as const, minutes: until(end), ago };
}

// Start opens the device check and the room only between the booked start and end. A link made before
// booking existed has no times and is always open.
export const startLocked = (session: { scheduledStartUtc: Date | null; scheduledEndUtc: Date | null } | null, now = new Date()) =>
  !!session?.scheduledStartUtc && !!session.scheduledEndUtc && ["locked", "over"].includes(waitState(session.scheduledStartUtc, session.scheduledEndUtc, now).phase);

// The booked time went by and the candidate never joined, whether or not the clock job has said so yet.
export const missedBooking = (session: { status: string; scheduledEndUtc: Date | null } | null, now = new Date()) =>
  !!session?.scheduledEndUtc && (session.status === "Missed" || (session.status === "Not started" && session.scheduledEndUtc <= now));

export function countdown(minutes: number) {
  const days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60), rest = minutes % 60;
  if (days) return `${days} ${days === 1 ? "day" : "days"}${hours ? ` ${hours} h` : ""}`;
  return hours ? `${hours} h${rest ? ` ${rest} min` : ""}` : `${rest} min`;
}
