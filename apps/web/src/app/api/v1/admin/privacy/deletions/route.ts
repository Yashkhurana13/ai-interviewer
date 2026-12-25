import { apiError, AccessError } from "@/server/core/errors";
import { requirePrincipal } from "@/server/core/principal";
import { deleteCandidate, deletionInput, listDeletionRequests } from "@/server/privacy/deletion.service";

const headers = { "Cache-Control": "no-store" };
// The owner's list of deletion requests that are still open.
export async function GET() {
  try {
    return Response.json({ success: true, data: await listDeletionRequests(await requirePrincipal()), error: null }, { headers });
  } catch (error) { return apiError(error); }
}

// Carries out one request. The confirmation word is part of the body, so a bare call deletes nothing.
export async function POST(request: Request) {
  try {
    const principal = await requirePrincipal();
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AccessError("ACCESS_DENIED", "Reload this page and try again.", 403);
    const parsed = deletionInput.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return Response.json({ success: false, data: null, error: { code: "INVALID_INPUT", message: "Send the candidate id and the word delete to confirm.",
      details: { fieldErrors: parsed.error.issues.map(issue => ({ field: String(issue.path[0] ?? "body"), reason: issue.path[0] === "confirm" ? "Send the word delete." : "Send a valid candidate id." })) },
      errorId: crypto.randomUUID() } }, { status: 400, headers });
    return Response.json({ success: true, data: await deleteCandidate(principal, parsed.data.candidateId), error: null }, { headers });
  } catch (error) { return apiError(error); }
}
