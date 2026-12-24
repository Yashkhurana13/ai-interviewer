import { z } from "zod";
import { configuration } from "@/server/core/config";
import { requirePrincipal } from "@/server/core/principal";
import { AccessError, apiError } from "@/server/core/errors";
import { readRole } from "@/server/roles/service";
import { createDraft, DraftGenerationError, DraftInProgressError, latestPlan, PlanConflictError, writePlan } from "@/server/plans/draft.service";
import { planWriteSchema } from "@/server/plans/draft.contract";
import { PlannerSetupError } from "@/server/providers/llm.provider";

const headers = { "Cache-Control": "no-store" };
const idempotencyKey = z.string().trim().min(1).max(128);
type Context = RouteContext<"/api/v1/roles/[roleId]/plans">;

async function handle(context: Context, request: Request) {
  try {
    const principal = await requirePrincipal();
    const write = request.method !== "GET" && request.method !== "HEAD";
    if (write) {
      if (request.headers.get("origin") !== new URL(configuration().AUTH_URL).origin) {
        throw new AccessError("ACCESS_DENIED", "Open the app at its configured address and try again.", 403);
      }
      if (request.method === "POST" && !idempotencyKey.safeParse(request.headers.get("Idempotency-Key")).success) {
        return failure("INVALID_INPUT", "A valid Idempotency-Key header is required.", 400);
      }
    }
    const id = z.uuid().safeParse((await context.params).roleId);
    const role = id.success && await readRole(principal, id.data);
    if (!role) return failure("NOT_FOUND", "This role is unavailable.", 404);

    const query = z.strictObject({ version: z.coerce.number().int().positive().optional() }).parse(Object.fromEntries(new URL(request.url).searchParams));
    const approval = request.method === "POST" && new URL(request.url).pathname.endsWith("/plans/approve");
    const input = approval ? planWriteSchema.options[1].parse(await request.json().catch(() => null))
      : request.method === "PUT" ? planWriteSchema.options[0].parse(await request.json().catch(() => null)) : null;
    const data = input ? await writePlan(principal, role, input) : write ? await createDraft(principal, role) : await latestPlan(role, undefined, query.version);
    if ((write || query.version) && !data) return failure("NOT_FOUND", "This plan is unavailable. Return to the latest plan.", 404);
    return Response.json({ success: true, data, error: null }, { headers });
  } catch (error) {
    if (error instanceof z.ZodError) {
      const details = Object.fromEntries(error.issues.map(issue => [issue.path.filter(part => part !== "plan").join("."), [issue.message]]));
      return failure("INVALID_INPUT", "Check the plan fields and try again.", 400, details);
    }
    if (error instanceof PlanConflictError) return failure("PLAN_CHANGED", error.message, 409);
    if (error instanceof PlannerSetupError) return failure("PLANNER_SETUP_REQUIRED", error.message, 503);
    if (error instanceof DraftInProgressError) return failure("DRAFT_IN_PROGRESS", error.message, 409);
    if (error instanceof DraftGenerationError) return failure("DRAFT_UNAVAILABLE", error.message, 502);
    return apiError(error);
  }
}

function failure(code: string, message: string, status: number, details: Record<string, string[]> | null = null) {
  return Response.json({ success: false, data: null, error: {
    code, message, details, errorId: crypto.randomUUID(),
  } }, { status, headers });
}

export function GET(request: Request, context: Context) {
  return handle(context, request);
}

export function POST(request: Request, context: Context) {
  return handle(context, request);
}

export function PUT(request: Request, context: Context) {
  return handle(context, request);
}
