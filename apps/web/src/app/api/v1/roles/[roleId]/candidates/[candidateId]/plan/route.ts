import { candidatePath } from "@/server/candidates/candidate.contract";
import { apiError, AccessError } from "@/server/core/errors";
import { requirePrincipal } from "@/server/core/principal";
import { readCandidatePlan } from "@/server/plans/interview-plan-query.service";
import { readRole } from "@/server/roles/service";

// The owner's read of one candidate's interview plan. There is no way to change it. Every miss gives
// the same answer, so the address of a role or candidate cannot be probed.
export async function GET(_request: Request, context: { params: Promise<{ roleId: string; candidateId: string }> }) {
  try {
    const principal = await requirePrincipal(), path = candidatePath.safeParse(await context.params);
    const role = path.success && path.data.candidateId ? await readRole(principal, path.data.roleId) : null;
    const data = role && await readCandidatePlan(role, path.data!.candidateId!);
    if (!data) throw new AccessError("ACCESS_DENIED", "This interview plan is unavailable.", 404);
    return Response.json({ success: true, data, error: null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
