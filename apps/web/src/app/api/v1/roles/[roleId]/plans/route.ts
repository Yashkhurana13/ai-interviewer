import { z } from "zod";
import { requirePrincipal } from "@/server/core/principal";
import { AccessError, apiError } from "@/server/core/errors";
import { readRole } from "@/server/roles/service";
import { createDraft, DraftGenerationError, latestPlan } from "@/server/plans/draft.service";

const headers = { "Cache-Control": "no-store" };

async function handle(request: Request, context: RouteContext<"/api/v1/roles/[roleId]/plans">) {
  try {
    const principal = await requirePrincipal();
    if (request.method === "POST" && request.headers.get("origin") !== new URL(request.url).origin) {
      throw new AccessError("ACCESS_DENIED", "Reload this page and try again.", 403);
    }
    const id = z.uuid().safeParse((await context.params).roleId);
    const role = id.success && await readRole(principal, id.data);
    if (!role) return failure("NOT_FOUND", "This role is unavailable.", 404);

    const data = request.method === "GET" ? await latestPlan(role) : await createDraft(principal, role);
    if (request.method === "POST" && !data) return failure("NOT_FOUND", "This role is unavailable.", 404);
    return Response.json({ success: true, data, error: null }, { headers });
  } catch (error) {
    if (error instanceof DraftGenerationError) return failure("DRAFT_UNAVAILABLE", error.message, 502);
    return apiError(error);
  }
}

function failure(code: string, message: string, status: number) {
  return Response.json({ success: false, data: null, error: {
    code, message, details: null, errorId: crypto.randomUUID(),
  } }, { status, headers });
}

export const GET = handle;
export const POST = handle;
