// The booking rules: which start times exist, and whether one more interview fits. No database and
// no clock of its own, so every rule can be read and checked here.
export type SlotRules = {
  stepMinutes: number; bufferMinutes: number; openMinute: number; closeMinute: number; timeZone: string;
  minNoticeMinutes: number; horizonDays: number; capacity: number;
};
export type Reservation = { start: Date; end: Date };
const minute = 60_000, day = 86_400_000;

const formats = new Map<string, Intl.DateTimeFormat>();
// The wall clock of a zone at an instant, written as if it were UTC, so it can be compared and added to.
function wallClock(at: number, timeZone: string) {
  let format = formats.get(timeZone);
  if (!format) formats.set(timeZone, format = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }));
  const part = Object.fromEntries(format.formatToParts(at).map(item => [item.type, Number(item.value)]));
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute);
}

// Every instant that shows this wall clock: none when the clock jumps over it, two when it repeats.
function instants(wall: number, timeZone: string) {
  const offsets = new Set([wall - day, wall + day].map(near => wallClock(near, timeZone) - near));
  return [...offsets].map(offset => wall - offset).filter(at => wallClock(at, timeZone) === wall).sort((a, b) => a - b);
}

// Every start on the grid inside the booking window. The whole interview fits in the local working day.
export function gridStarts(rules: SlotRules, durationSeconds: number, now: Date) {
  const earliest = now.getTime() + rules.minNoticeMinutes * minute, latest = now.getTime() + rules.horizonDays * day;
  const firstDay = Math.floor(wallClock(earliest, rules.timeZone) / day) * day, lastDay = wallClock(latest, rules.timeZone);
  const starts: Date[] = [];
  for (let localDay = firstDay; localDay <= lastDay; localDay += day)
    for (let at = rules.openMinute; at < rules.closeMinute; at += rules.stepMinutes)
      for (const start of instants(localDay + at * minute, rules.timeZone)) {
        const end = wallClock(start + durationSeconds * 1000, rules.timeZone);
        if (start >= earliest && start <= latest && end <= localDay + rules.closeMinute * minute && end > localDay + rules.openMinute * minute) starts.push(new Date(start));
      }
  return starts.sort((a, b) => a.getTime() - b.getTime());
}

// The most reservations that run at the same moment inside [start, end). Two that both overlap the
// interval but not each other count once.
export function peakReservations(reservations: Reservation[], start: Date, end: Date) {
  const inside = reservations.filter(item => item.start < end && item.end > start);
  // The peak is reached at the start of the interval or where one of them begins.
  return Math.max(0, ...[start, ...inside.map(item => item.start)].filter(at => at >= start)
    .map(at => inside.filter(item => item.start <= at && item.end > at).length));
}

// Each reservation holds its place until the gap after it is over, the new one included.
export function fits(reservations: Reservation[], start: Date, durationSeconds: number, rules: SlotRules) {
  const held = (end: Date) => new Date(end.getTime() + rules.bufferMinutes * minute);
  return peakReservations(reservations.map(item => ({ start: item.start, end: held(item.end) })), start,
    held(new Date(start.getTime() + durationSeconds * 1000))) < rules.capacity;
}
