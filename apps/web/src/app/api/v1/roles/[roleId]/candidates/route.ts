import { requirePrincipal } from "@/server/core/principal";
import { apiError, AccessError } from "@/server/core/errors";
import { readRole } from "@/server/roles/service";
import { candidateInput, candidatePath, candidateQuery } from "@/server/candidates/candidate.contract";
import { listCandidates } from "@/server/candidates/candidates.service";
import { issueInvitation } from "@/server/candidates/invitations.service";

const headers = { "Cache-Control": "no-store" };
export async function GET(request: Request, context: { params: Promise<{ roleId: string }> }) {
  try {
    const principal = await requirePrincipal(), path = candidatePath.safeParse(await context.params);
    const role = path.success && await readRole(principal, path.data.roleId);
    if (!role) throw new AccessError("ACCESS_DENIED", "This role is unavailable. Return to Roles.", 404);
    const query = candidateQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!query.success) throw new AccessError("ACCESS_DENIED", "Clear the candidate filters and try again.", 400);
    return Response.json({ success: true, data: await listCandidates(role, query.data), error: null }, { headers });
  } catch (error) { return apiError(error); }
}
export async function POST(request: Request, context: { params: Promise<{ roleId: string }> }) {
  try {
    const principal = await requirePrincipal();
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AccessError("ACCESS_DENIED", "Reload this page and try again.", 403);
    const path = candidatePath.safeParse(await context.params);
    const role = path.success && await readRole(principal, path.data.roleId);
    if (!role) throw new AccessError("ACCESS_DENIED", "This role is unavailable. Return to Roles.", 404);
    const text = await request.text();
    let input;
    try { input = text.length <= 4096 && candidateInput.safeParse(JSON.parse(text)); } catch { /* Invalid JSON uses the form error below. */ }
    if (!input || !input.success) throw new AccessError("ACCESS_DENIED", "Enter a name and a valid email address, then try again.", 400);
    return Response.json({ success: true, data: await issueInvitation(principal, role, input.data), error: null }, { status: 201, headers });
  } catch (error) { return apiError(error); }
}
