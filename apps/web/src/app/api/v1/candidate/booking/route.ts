import { cookies } from "next/headers";
import { AccessError, apiError } from "@/server/core/errors";
import { admissionCookie } from "@/server/candidates/invitations.service";
import { retryKey } from "@/server/candidates/candidate.contract";
import { configuration } from "@/server/core/config";
import { bookingInput } from "@/server/scheduling/booking.contract";
import { bookInterview } from "@/server/scheduling/booking.service";

const headers = { "Cache-Control": "no-store" };
export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AccessError("ACCESS_DENIED", "Reload this page and try again.", 403);
    const text = await request.text();
    let body: unknown;
    try { body = text.length <= 4096 ? JSON.parse(text) : null; } catch { /* Invalid JSON is reported with the fields below. */ }
    const input = bookingInput.safeParse(body), key = retryKey.safeParse(request.headers.get("idempotency-key"));
    const fieldErrors = [...(input.success ? [] : input.error.issues.map(issue => ({ field: String(issue.path[0] ?? "body"), reason: issue.message }))),
      ...(key.success ? [] : [{ field: "Idempotency-Key", reason: "Send a retry key of 8 to 200 letters, digits, hyphens or underscores." }])];
    if (!input.success || !key.success) return Response.json({ success: false, data: null, error: { code: "INVALID_INPUT", message: "Pick a start time and a time zone, then try again.",
      details: { fieldErrors }, errorId: crypto.randomUUID() } }, { status: 400, headers });
    const jar = await cookies(), { token, ...wanted } = input.data, name = admissionCookie(token.split(".")[0]);
    const { browserSecret, accessUntil, booking } = await bookInterview(token, jar.get(name)?.value, wanted, key.data);
    if (browserSecret) jar.set(name, browserSecret, { httpOnly: true, sameSite: "lax", path: "/", secure: new URL(configuration().AUTH_URL).protocol === "https:", expires: accessUntil });
    return Response.json({ success: true, data: booking, error: null }, { status: 201, headers });
  } catch (error) { return apiError(error); }
}
