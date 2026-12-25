import { configuration } from "@/server/core/config";

export type Email = { to: string; subject: string; html: string; text: string };
// accepted: the mail service took the email (not proof that anyone received or read it).
// rejected: it will never take this email as it is, for example a malformed address.
// unavailable: it could not be reached or is limiting us. Trying again later may work.
export type SendResult = { outcome: "accepted"; receipt: string } | { outcome: "rejected" | "unavailable" };

// The one place that talks to Resend. The retry key makes Resend drop a repeat of the same
// delivery inside its deduplication window, so a job that runs twice does not email twice.
export async function sendEmail(email: Email, retryKey: string): Promise<SendResult> {
  const config = configuration();
  try {
    const response = await fetch(new URL("/emails", config.RESEND_API_URL), { method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${config.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": retryKey },
      body: JSON.stringify({ from: config.RESEND_FROM, to: [email.to], reply_to: config.INTERVIEW_REPLY_TO, subject: email.subject, html: email.html, text: email.text }) });
    if (response.ok) {
      const receipt = (await response.json().catch(() => null))?.id;
      return typeof receipt === "string" && receipt ? { outcome: "accepted", receipt: receipt.slice(0, 200) } : { outcome: "unavailable" };
    }
    // 400, 422: the email itself is refused. Everything else (keys, limits, outages) is ours or theirs to fix.
    return { outcome: [400, 422].includes(response.status) ? "rejected" : "unavailable" };
  } catch { return { outcome: "unavailable" }; }
}
