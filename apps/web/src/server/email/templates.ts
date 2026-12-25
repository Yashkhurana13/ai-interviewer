import { configuration } from "@/server/core/config";
import type { Email } from "./resend";

const escape = (value: string) => value.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);
// "2026-12-15 10:14" in the given zone.
const clock = (at: Date, timeZone: string) => new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "short" }).format(at);
const zoneName = (at: Date, timeZone: string) => new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "long" }).formatToParts(at).find(part => part.type === "timeZoneName")?.value ?? timeZone;

// The shared envelope of every candidate email: plain layout, one button, the full link as text, and
// who sent it and why. Paragraphs are plain text and are escaped here.
function layout(heading: string, firstName: string, paragraphs: string[], button: string, link: string, notes: string[]) {
  const { ORGANISATION_NAME: organisation, INTERVIEW_REPLY_TO: replyTo } = configuration();
  const footer = `Sent for ${organisation} by its interview service. Questions? Write to ${replyTo}. You get this because ${organisation} invited you to interview.`;
  const fallback = "If the button doesn't work, copy this link into Chrome or Edge:";
  const text = [heading, `Hi ${firstName},`, ...paragraphs, `${button}: ${link}`, ...notes, footer].join("\n\n");
  const p = (value: string, style = "margin:0 0 16px") => `<p style="${style}">${escape(value)}</p>`, small = "margin:0 0 12px;font-size:13px;color:#555";
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;color:#111;font-size:15px;line-height:1.5">
<div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #ddd;border-radius:8px;padding:28px">
<p style="margin:0 0 20px;font-weight:bold">${escape(organisation)}</p>
<h1 style="margin:0 0 20px;font-size:20px;font-weight:normal">${escape(heading)}</h1>
${p(`Hi ${firstName},`)}${paragraphs.map(value => p(value)).join("")}
<p style="margin:0 0 20px"><a href="${escape(link)}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:10px 20px;border-radius:6px">${escape(button)}</a></p>
${p(fallback, "margin:0 0 4px;font-size:13px;color:#555")}<p style="margin:0 0 16px;font-family:monospace;font-size:13px;word-break:break-all">${escape(link)}</p>
${notes.map(value => p(value, small)).join("")}<hr style="border:0;border-top:1px solid #ddd;margin:16px 0">${p(footer, "margin:0;font-size:12px;color:#555")}
</div></body></html>`;
  return { html, text };
}

export function invitationEmail(to: { name: string; email: string }, role: { title: string; durationSeconds: number }, link: string, expiresAtUtc: Date): Email {
  const { ORGANISATION_NAME: organisation, EMAIL_TIME_ZONE: zone } = configuration();
  const body = layout("Pick a time for your first-round interview", to.name.trim().split(/\s+/)[0], [
    `${organisation} invites you to a ${role.durationSeconds / 60}-minute first interview for ${role.title}. An AI interviewer asks about the role and your projects, by voice and video in your browser. A person at ${organisation} reviews it and makes every decision.`,
    "Choose any free time before the link expires. Times are shown in your own time zone.",
  ], "Pick a time", link, [`This link works until ${clock(expiresAtUtc, zone)} ${zoneName(expiresAtUtc, zone)} (${clock(expiresAtUtc, "UTC")} UTC). It is only for you, so please don't forward it.`]);
  return { to: to.email, subject: `Book your interview for ${role.title} at ${organisation}`, ...body };
}
