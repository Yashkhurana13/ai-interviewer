import { cookies } from "next/headers";
import { configuration } from "@/server/core/config";
import { AccessError, apiError } from "@/server/core/errors";
import { admissionCookie } from "@/server/candidates/invitations.service";
import { interviewInput } from "@/server/interviews/interview.contract";
import { joinInterview, leaveInterview } from "@/server/interviews/interview.service";

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AccessError("ACCESS_DENIED", "Reload this page and try again.", 403);
    const text = await request.text();
    let input;
    try { input = text.length <= 4096 && interviewInput.safeParse(JSON.parse(text)); } catch { /* Invalid JSON uses the same useful response. */ }
    if (!input || !input.success) throw new AccessError("ACCESS_DENIED", "Use your invite link to join the interview.", 400);
    const data = input.data, jar = await cookies(), secret = jar.get(admissionCookie(data.token.split(".")[0]))?.value;
    const reply = (result: unknown) => Response.json({ success: true, data: result, error: null }, { headers: { "Cache-Control": "no-store" } });
    if (data.action === "leave") return reply(await leaveInterview(data.token, secret, data.sessionId));
    const { accessUntil, ...pass } = await joinInterview(data.token, secret);
    // The browser keeps its access as long as the server does, so a dropped candidate can come back.
    if (secret) jar.set(admissionCookie(data.token.split(".")[0]), secret, { httpOnly: true, sameSite: "lax", path: "/",
      secure: new URL(configuration().AUTH_URL).protocol === "https:", expires: accessUntil });
    return reply(pass);
  } catch (error) { return apiError(error); }
}
