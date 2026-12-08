import { requirePrincipal } from "@/server/core/principal";
import { apiError, AccessError } from "@/server/core/errors";
import { roleInput, roleQuery } from "@/server/roles/contracts";
import { createRole, listRoles, readRole } from "@/server/roles/service";

const headers = { "Cache-Control": "no-store" };
function failure(message: string, status = 400, details: unknown = null) {
  return Response.json({ success: false, data: null, error: { code: status === 404 ? "NOT_FOUND" : "INVALID_INPUT", message, details, errorId: crypto.randomUUID() } }, { status, headers });
}
export async function GET(request: Request) {
  try {
    const principal = await requirePrincipal();
    const parsed = roleQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) return failure("Check the role filters and try again.");
    const data = parsed.data.id ? await readRole(principal, parsed.data.id) : await listRoles(principal, parsed.data);
    return data ? Response.json({ success: true, data, error: null }, { headers }) : failure("This role is unavailable. Return to Roles.", 404);
  } catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try {
    const principal = await requirePrincipal();
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AccessError("ACCESS_DENIED", "Reload this page and try again.", 403);
    // Bound JSON before parsing: a job description is at most 10,000 characters.
    const text = await request.text();
    if (text.length > 64000) return failure("Use a shorter job description.");
    let body: unknown;
    try { body = JSON.parse(text); } catch { return failure("Send a valid role form and try again."); }
    const parsed = roleInput.safeParse(body);
    if (!parsed.success) return failure("Check the highlighted fields and try again.", 400, parsed.error.flatten().fieldErrors);
    return Response.json({ success: true, data: await createRole(principal, parsed.data), error: null }, { status: 201, headers });
  } catch (error) { return apiError(error); }
}
