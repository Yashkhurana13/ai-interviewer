import { z } from "zod";
import { apiError, AccessError } from "@/server/core/errors";
import { requirePrincipal } from "@/server/core/principal";
import { closeInput, closeRoleAndAnonymise } from "@/server/privacy/anonymization.service";

const headers = { "Cache-Control": "no-store" };
// Closes a role and starts the removal of its candidates' personal data. This cannot be undone,
// so the body must carry the confirmation word.
export async function POST(request: Request, context: { params: Promise<{ roleId: string }> }) {
  try {
    const principal = await requirePrincipal();
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AccessError("ACCESS_DENIED", "Reload this page and try again.", 403);
    if (!closeInput.safeParse(await request.json().catch(() => null)).success) return Response.json({ success: false, data: null, error: { code: "INVALID_INPUT",
      message: "Send the word close to confirm.", details: { fieldErrors: [{ field: "confirm", reason: "Send the word close." }] }, errorId: crypto.randomUUID() } }, { status: 400, headers });
    const roleId = z.uuid().safeParse((await context.params).roleId);
    const data = roleId.success ? await closeRoleAndAnonymise(principal, roleId.data) : null;
    if (!data) throw new AccessError("ACCESS_DENIED", "This role is unavailable.", 404);
    return Response.json({ success: true, data, error: null }, { headers });
  } catch (error) { return apiError(error); }
}
