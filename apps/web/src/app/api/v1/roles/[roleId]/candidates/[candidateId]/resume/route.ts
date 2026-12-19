import { requirePrincipal } from "@/server/core/principal";
import { AccessError, apiError } from "@/server/core/errors";
import { resumePath } from "@/server/candidates/resume.contract";
import { recruiterResumeUrl } from "@/server/candidates/resume.service";

export async function GET(_request: Request, context: { params: Promise<{ roleId: string; candidateId: string }> }) {
  try {
    const principal = await requirePrincipal(), path = resumePath.safeParse(await context.params);
    if (!path.success) throw new AccessError("ACCESS_DENIED", "This resume is unavailable. Return to the candidate list.", 404);
    return Response.json({ success: true, data: await recruiterResumeUrl(principal, path.data.roleId, path.data.candidateId), error: null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
