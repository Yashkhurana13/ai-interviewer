import { configuration } from "@/server/core/config";
import { dayText, offsetText, rangeText, timeText, zoneText } from "@/server/core/time-zone";
import type { Email } from "./resend";

const escape = (value: string) => value.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);
// "2026-12-15 10:14" in the given zone.
const clock = (at: Date, timeZone: string) => new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "short" }).format(at);

// The shared envelope of every candidate email: plain layout, one button, the full link as text, and
// who sent it and why. Paragraphs are plain text and are escaped here.
function layout(heading: string, firstName: string, paragraphs: string[], button: string, link: string, notes: string[], time?: { local: string; utc: string }) {
  const { ORGANISATION_NAME: organisation, INTERVIEW_REPLY_TO: replyTo } = configuration();
  const footer = `Sent for ${organisation} by its interview service. Questions? Write to ${replyTo}. You get this because ${organisation} invited you to interview.`;
  const fallback = "If the button doesn't work, copy this link into Chrome or Edge:";
  const text = [heading, `Hi ${firstName},`, paragraphs[0], ...(time ? [`${time.local}\n${time.utc}`] : []), ...paragraphs.slice(1), `${button}: ${link}`, ...notes, footer].join("\n\n");
  const p = (value: string, style = "margin:0 0 16px") => `<p style="${style}">${escape(value)}</p>`, small = "margin:0 0 12px;font-size:13px;color:#555";
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;color:#111;font-size:15px;line-height:1.5">
<div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #ddd;border-radius:8px;padding:28px">
<p style="margin:0 0 20px;font-weight:bold">${escape(organisation)}</p>
<h1 style="margin:0 0 20px;font-size:20px;font-weight:normal">${escape(heading)}</h1>
${p(`Hi ${firstName},`)}${p(paragraphs[0])}${time ? `<div style="border:1px solid #ddd;border-radius:8px;padding:12px 16px;margin:0 0 16px">${p(time.local, "margin:0")}${p(time.utc, "margin:0;font-size:13px;color:#555")}</div>` : ""}${paragraphs.slice(1).map(value => p(value)).join("")}
<p style="margin:0 0 20px"><a href="${escape(link)}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:10px 20px;border-radius:6px">${escape(button)}</a></p>
${p(fallback, "margin:0 0 4px;font-size:13px;color:#555")}<p style="margin:0 0 16px;font-family:monospace;font-size:13px;word-break:break-all">${escape(link)}</p>
${notes.map(value => p(value, small)).join("")}<hr style="border:0;border-top:1px solid #ddd;margin:16px 0">${p(footer, "margin:0;font-size:12px;color:#555")}
</div></body></html>`;
  return { html, text };
}

export function invitationEmail(to: { name: string; email: string }, role: { title: string; durationSeconds: number }, link: string, expiresAtUtc: Date): Email {
  const { ORGANISATION_NAME: organisation, EMAIL_TIME_ZONE: zone, SLOT_HORIZON_DAYS } = configuration();
  const body = layout("Pick a time for your first-round interview", to.name.trim().split(/\s+/)[0], [
    `${organisation} invites you to a ${role.durationSeconds / 60}-minute first interview for ${role.title}. An AI interviewer asks about the role and your projects, by voice and video in your browser. A person at ${organisation} reviews it and makes every decision.`,
    `Choose any free time in the next ${SLOT_HORIZON_DAYS} days. Times are shown in your own time zone.`,
  ], "Pick a time", link, [`This link works until ${clock(expiresAtUtc, zone)} ${zoneText(expiresAtUtc, zone)} (${clock(expiresAtUtc, "UTC")} UTC). It is only for you, so please don't forward it.`]);
  return { to: to.email, subject: `Book your interview for ${role.title} at ${organisation}`, ...body };
}

// A booked time on the candidate's own clock and in UTC. The offset tells the two halves of a repeated
// hour apart when the clocks change.
function bookedTime(start: Date, end: Date, zone: string) {
  return { local: rangeText(start, end, zone),
    utc: `${zoneText(start, zone)} (${offsetText(start, zone)}) · ${rangeText(start, end, "UTC")} UTC` };
}

// Says how long is really left: a runner that was down can send this late.
export function reminderEmail(to: { name: string; email: string }, role: { title: string }, booked: { start: Date; end: Date; timeZone: string }, link: string): Email {
  const { ORGANISATION_NAME: organisation } = configuration(), { start, end, timeZone } = booked, left = Math.max(1, Math.round((start.getTime() - Date.now()) / 60_000));
  const soon = `in ${left} ${left === 1 ? "minute" : "minutes"}`;
  const body = layout(`Your interview starts ${soon}`, to.name.trim().split(/\s+/)[0], [`A quick reminder of your interview for ${role.title}:`,
    "Use Chrome or Edge on a computer, in a quiet room. Headphones help. The page opens with a short device check.",
  ], "Open your interview page", link, [`The Start button unlocks at ${timeText(start, timeZone)}, and the interview ends at ${timeText(end, timeZone)}.`], bookedTime(start, end, timeZone));
  return { to: to.email, subject: `Starts ${soon}: your ${organisation} interview`, ...body };
}

export function bookingEmail(to: { name: string; email: string }, booked: { start: Date; end: Date; timeZone: string }, link: string): Email {
  const { INTERVIEW_REPLY_TO: replyTo } = configuration(), { start, end, timeZone } = booked, starts = timeText(start, timeZone), ends = timeText(end, timeZone);
  const body = layout("Your interview is booked", to.name.trim().split(/\s+/)[0], ["Thanks for booking. Here is your time:",
    "Before then, please agree to the recording terms and upload your resume. It takes about 5 minutes, and the interviewer uses your resume to plan its questions.",
  ], "Open your interview page", link, [`The Start button unlocks at ${starts}. If you join late, the interview still ends at ${ends}. Need a different time? Write to ${replyTo}.`], bookedTime(start, end, timeZone));
  return { to: to.email, subject: `Booked: your interview on ${dayText(start, timeZone)} at ${starts} (${offsetText(start, timeZone)})`, ...body };
}
