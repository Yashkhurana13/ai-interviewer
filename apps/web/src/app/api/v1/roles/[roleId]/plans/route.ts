import { z } from "zod";
import { configuration } from "@/server/core/config";
import { requirePrincipal } from "@/server/core/principal";
import { AccessError, apiError } from "@/server/core/errors";
import { readRole } from "@/server/roles/service";
import { createDraft, DraftGenerationError, DraftInProgressError, latestPlan } from "@/server/plans/draft.service";
import { PlannerSetupError } from "@/server/providers/llm.provider";

const headers = { "Cache-Control": "no-store" };
const idempotencyKey = z.string().trim().min(1).max(128);
type Context = RouteContext<"/api/v1/roles/[roleId]/plans">;

async function handle(context: Context, write?: Request) {
  try {
    const principal = await requirePrincipal();
    if (write) {
      if (write.headers.get("origin") !== new URL(configuration().AUTH_URL).origin) {
        throw new AccessError("ACCESS_DENIED", "Open the app at its configured address and try again.", 403);
      }
      if (!idempotencyKey.safeParse(write.headers.get("Idempotency-Key")).success) {
        return failure("INVALID_INPUT", "A valid Idempotency-Key header is required.", 400);
      }
    }
    const id = z.uuid().safeParse((await context.params).roleId);
    const role = id.success && await readRole(principal, id.data);
    if (!role) return failure("NOT_FOUND", "This role is unavailable.", 404);

    const data = write ? await createDraft(principal, role) : await latestPlan(role);
    if (write && !data) return failure("NOT_FOUND", "This role is unavailable.", 404);
    return Response.json({ success: true, data, error: null }, { headers });
  } catch (error) {
    if (error instanceof PlannerSetupError) return failure("PLANNER_SETUP_REQUIRED", error.message, 503);
    if (error instanceof DraftInProgressError) return failure("DRAFT_IN_PROGRESS", error.message, 409);
    if (error instanceof DraftGenerationError) return failure("DRAFT_UNAVAILABLE", error.message, 502);
    return apiError(error);
  }
}

function failure(code: string, message: string, status: number) {
  return Response.json({ success: false, data: null, error: {
    code, message, details: null, errorId: crypto.randomUUID(),
  } }, { status, headers });
}

export function GET(_request: Request, context: Context) {
  return handle(context);
}

export function POST(request: Request, context: Context) {
  return handle(context, request);
}
