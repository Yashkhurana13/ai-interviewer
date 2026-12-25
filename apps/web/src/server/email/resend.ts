import { configuration } from "@/server/core/config";

export type Email = { to: string; subject: string; html: string; text: string };
// accepted: the mail service took the email (not proof that anyone received or read it).
// rejected: it does not accept the candidate's address.
// setup: it refuses our key, sender or request. Only a change to our settings helps.
// busy: our limit is used up for now, so it did not take the email.
// unavailable: no clear answer, so it may still have taken the email.
export type SendResult = { outcome: "accepted"; receipt: string } | { outcome: "rejected" | "setup" | "busy" | "unavailable" };

// Resend recognises a repeat by its key only for 24 hours, and only when the request is the same.
export const repeatWindowHours = 24;
export function emailRequest(email: Email) {
  const config = configuration();
  return JSON.stringify({ from: config.RESEND_FROM, to: [email.to], reply_to: config.INTERVIEW_REPLY_TO, subject: email.subject, html: email.html, text: email.text });
}

// The one place that talks to Resend. The same request with the same retry key sends one email.
export async function sendEmail(request: string, retryKey: string): Promise<SendResult> {
  const config = configuration();
  try {
    const response = await fetch(new URL("/emails", config.RESEND_API_URL), { method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${config.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": retryKey }, body: request });
    const answer = await response.json().catch(() => null);
    if (response.ok) return typeof answer?.id === "string" && answer.id ? { outcome: "accepted", receipt: answer.id.slice(0, 200) } : { outcome: "unavailable" };
    // Resend names the field it refuses: "Invalid `to` field". Any other refusal is about our key, sender or request.
    if ([400, 422].includes(response.status)) return { outcome: String(answer?.message).includes("`to`") ? "rejected" : "setup" };
    return { outcome: [401, 403].includes(response.status) ? "setup" : response.status === 429 ? "busy" : "unavailable" };
  } catch { return { outcome: "unavailable" }; }
}
