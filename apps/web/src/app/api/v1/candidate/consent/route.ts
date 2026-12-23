import { cookies } from "next/headers";
import { configuration } from "@/server/core/config";
import { AccessError, apiError } from "@/server/core/errors";
import { currentDisclosure } from "@/server/providers/disclosures";
import { consentInput, consentQuery } from "@/server/candidates/consent.contract";
import { readCandidateInvitation } from "@/server/candidates/candidate-access.service";
import { admitInvitation, admissionCookie } from "@/server/candidates/invitations.service";
import { withdrawConsent } from "@/server/interviews/interview.service";
import { hasCurrentConsent, recordConsent, requireCapturePermission } from "@/server/candidates/consent.service";

const success = (data: unknown) => Response.json({ success: true, data, error: null }, { headers: { "Cache-Control": "no-store" } });
export async function GET(request: Request) {
  try {
    const query = consentQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!query.success) throw new AccessError("ACCESS_DENIED", "Use your invite link to review consent.", 400);
    const { token } = query.data, jar = await cookies();
    await requireCapturePermission(token, jar.get(admissionCookie(token.split(".")[0]))?.value);
    return success({ captureAllowed: true });
  } catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AccessError("ACCESS_DENIED", "Reload this page and try again.", 403);
    const text = await request.text();
    let input;
    try { input = text.length <= 4096 && consentInput.safeParse(JSON.parse(text)); } catch { /* Invalid JSON uses the same useful response. */ }
    if (!input || !input.success) throw new AccessError("ACCESS_DENIED", "Tick both boxes to agree, then try again using your invite link.", 400);
    const data = input.data, jar = await cookies(), name = admissionCookie(data.token.split(".")[0]), secret = jar.get(name)?.value;
    if (data.action === "open") {
      const { invite } = await readCandidateInvitation(data.token, secret);
      const admitted = await admitInvitation(data.token, { roleId: invite.candidate.roleId, candidateId: invite.candidateId }, secret);
      if (admitted.browserSecret) jar.set(name, admitted.browserSecret, { httpOnly: true, sameSite: "lax", path: "/", secure: new URL(configuration().AUTH_URL).protocol === "https:", expires: admitted.expiresAtUtc });
      return success({ sessionId: admitted.sessionId, disclosure: currentDisclosure(), captureAllowed: hasCurrentConsent(invite.session?.consent ?? null) });
    }
    return success(data.action === "accept"
      ? await recordConsent(data.token, secret, data.sessionId, data.version)
      : await withdrawConsent(data.token, secret, data.sessionId));
  } catch (error) { return apiError(error); }
}
