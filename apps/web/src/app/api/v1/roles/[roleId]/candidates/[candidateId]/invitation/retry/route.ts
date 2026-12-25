import { candidatePath, retryKey } from "@/server/candidates/candidate.contract";
import { candidateAttempts } from "@/server/candidates/candidates.service";
import { apiError, AccessError } from "@/server/core/errors";
import { requirePrincipal } from "@/server/core/principal";
import { retryDelivery } from "@/server/email/delivery.service";
import { readRole } from "@/server/roles/service";

const headers = { "Cache-Control": "no-store" };
// Sends a failed booking email again, to the same candidate with the same link. A delivery that is
// queued or already accepted is left as it is.
export async function POST(request: Request, context: { params: Promise<{ roleId: string; candidateId: string }> }) {
  try {
    const principal = await requirePrincipal();
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AccessError("ACCESS_DENIED", "Reload this page and try again.", 403);
    const key = retryKey.safeParse(request.headers.get("idempotency-key"));
    if (!key.success) return Response.json({ success: false, data: null, error: { code: "INVALID_INPUT", message: "Send a retry key with this request.",
      details: { fieldErrors: [{ field: "Idempotency-Key", reason: "Send a retry key of 8 to 200 letters, digits, hyphens or underscores." }] }, errorId: crypto.randomUUID() } }, { status: 400, headers });
    const path = candidatePath.safeParse(await context.params);
    const role = path.success && path.data.candidateId ? await readRole(principal, path.data.roleId) : null;
    // The candidate must belong to this role: another role's candidate is not told apart from none.
    if (!role || !await candidateAttempts(role, path.data!.candidateId!)) throw new AccessError("ACCESS_DENIED", "This candidate is unavailable. Reload the candidate list.", 404);
    return Response.json({ success: true, data: await retryDelivery(role.organisationId, path.data!.candidateId!, key.data), error: null }, { headers });
  } catch (error) { return apiError(error); }
}
