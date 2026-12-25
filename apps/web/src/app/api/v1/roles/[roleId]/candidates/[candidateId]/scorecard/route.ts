import { z } from "zod";
import { candidatePath } from "@/server/candidates/candidate.contract";
import { apiError, AccessError } from "@/server/core/errors";
import { requirePrincipal } from "@/server/core/principal";
import { readRole } from "@/server/roles/service";
import { readScorecard } from "@/server/scoring/scorecard-query.service";

const attempt = z.coerce.number().int().min(1).max(1000).optional();
// The owner's read of one interview's scorecard. Every miss gives the same answer, so the address
// of a role or candidate cannot be probed.
export async function GET(request: Request, context: { params: Promise<{ roleId: string; candidateId: string }> }) {
  try {
    const principal = await requirePrincipal();
    const path = candidatePath.safeParse(await context.params), number = attempt.safeParse(new URL(request.url).searchParams.get("attempt") ?? undefined);
    // A malformed attempt number is the caller's mistake; an address that leads nowhere is not told apart from no access.
    if (!number.success) return Response.json({ success: false, data: null, error: { code: "INVALID_INPUT", message: "Check the attempt number.",
      details: { fieldErrors: [{ field: "attempt", reason: "Enter a whole number from 1." }] }, errorId: crypto.randomUUID() } }, { status: 400, headers: { "Cache-Control": "no-store" } });
    const role = path.success && path.data.candidateId ? await readRole(principal, path.data.roleId) : null;
    const data = role && await readScorecard(role, path.data!.candidateId!, number.data);
    if (!data) throw new AccessError("ACCESS_DENIED", "This scorecard is unavailable.", 404);
    return Response.json({ success: true, data, error: null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
