import { ownerCredentials } from "@/server/core/auth-contract";
import { signIn } from "@/server/core/auth";
import { configuration } from "@/server/core/config";
import { apiError, AccessError } from "@/server/core/errors";

// ponytail: one demo owner, one process-local bucket; use a shared limiter if the app scales out.
let attempts = 0, windowEnds = 0;
export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(configuration().AUTH_URL).origin) throw new AccessError("ACCESS_DENIED", "Reload the sign-in page and try again.", 403);
    if (Date.now() >= windowEnds) { attempts = 0; windowEnds = Date.now() + 60000; }
    if (++attempts > 10) return Response.json({ success: false, data: null, error: { code: "RATE_LIMITED", message: "Too many sign-in attempts. Wait one minute and try again.", details: null, errorId: crypto.randomUUID() } }, { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "60" } });
    const text = await request.text();
    let body: unknown;
    try { body = text.length <= 8192 ? JSON.parse(text) : null; } catch { body = null; }
    const parsed = ownerCredentials.safeParse(body);
    if (!parsed.success) return Response.json({ success: false, data: null, error: { code: "INVALID_INPUT", message: "Enter a valid email and your password, then try again.", details: null, errorId: crypto.randomUUID() } }, { status: 400, headers: { "Cache-Control": "no-store" } });
    if (!(await signIn(parsed.data.email, parsed.data.password))) throw new AccessError("SIGN_IN_REQUIRED", "Email or password is incorrect. Check both and try again.", 401);
    return Response.json({ success: true, data: null, error: null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
