import { cookies } from "next/headers";
import { configuration } from "@/server/core/config";
import { apiError, AccessError } from "@/server/core/errors";
import { admissionInput, candidatePath } from "@/server/candidates/candidate.contract";
import { admitInvitation, admissionCookie } from "@/server/candidates/invitations.service";

export async function POST(request: Request, context: { params: Promise<{ roleId: string; candidateId: string }> }) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AccessError("ACCESS_DENIED", "Reload this page and try again.", 403);
    const path = candidatePath.safeParse(await context.params), text = await request.text();
    let input;
    try { input = text.length <= 4096 && admissionInput.safeParse(JSON.parse(text)); } catch { /* All invalid links have the same refusal. */ }
    if (!path.success || !path.data.candidateId || !input || !input.success) throw new AccessError("ACCESS_DENIED", "This invite link is unavailable. Ask the person who invited you for a new link.", 403);
    const jar = await cookies(), name = admissionCookie(input.data.token.split(".")[0]);
    const result = await admitInvitation(input.data.token, { roleId: path.data.roleId, candidateId: path.data.candidateId }, jar.get(name)?.value);
    if (result.browserSecret) jar.set(name, result.browserSecret, { httpOnly: true, sameSite: "lax", path: "/", secure: new URL(configuration().AUTH_URL).protocol === "https:", expires: result.expiresAtUtc });
    return Response.json({ success: true, data: { sessionId: result.sessionId, expiresAtUtc: result.expiresAtUtc }, error: null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
