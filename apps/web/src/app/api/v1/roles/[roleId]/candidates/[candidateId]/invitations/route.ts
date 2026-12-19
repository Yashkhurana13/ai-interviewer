import { requirePrincipal } from "@/server/core/principal";
import { apiError, AccessError } from "@/server/core/errors";
import { readRole } from "@/server/roles/service";
import { candidatePath, emptyInput } from "@/server/candidates/candidate.contract";
import { issueInvitation } from "@/server/candidates/invitations.service";

export async function POST(request: Request, context: { params: Promise<{ roleId: string; candidateId: string }> }) {
  try {
    const principal = await requirePrincipal();
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AccessError("ACCESS_DENIED", "Reload this page and try again.", 403);
    const path = candidatePath.safeParse(await context.params);
    const role = path.success && await readRole(principal, path.data.roleId);
    if (!role || !path.success || !path.data.candidateId) throw new AccessError("ACCESS_DENIED", "This candidate is unavailable. Reload the candidate list.", 404);
    const text = await request.text();
    let input;
    try { input = text.length <= 4096 && emptyInput.safeParse(JSON.parse(text)); } catch { /* Invalid JSON is refused below. */ }
    if (!input || !input.success) throw new AccessError("ACCESS_DENIED", "Reload the candidate list and try again.", 400);
    const data = await issueInvitation(principal, role, path.data.candidateId);
    return Response.json({ success: true, data, error: null }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
