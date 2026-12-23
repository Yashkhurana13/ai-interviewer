import { cookies } from "next/headers";
import { AccessError, apiError } from "@/server/core/errors";
import { resumeQuery } from "@/server/candidates/resume.contract";
import { admissionCookie } from "@/server/candidates/invitations.service";
import { requireCapturePermission } from "@/server/candidates/consent.service";
import { candidateResumeUrl, saveResume } from "@/server/candidates/resume.service";
import { MAX_RESUME_BYTES } from "@/server/providers/pdf.provider";

export const runtime = "nodejs";
const success = (data: unknown) => Response.json({ success: true, data, error: null }, { headers: { "Cache-Control": "no-store" } });
async function identity(request: Request) {
  const query = resumeQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) throw new AccessError("ACCESS_DENIED", "Use your invite link to upload your resume.", 400);
  const token = query.data.token, jar = await cookies();
  return { token, secret: jar.get(admissionCookie(token.split(".")[0]))?.value };
}
export async function GET(request: Request) {
  try { const { token, secret } = await identity(request); return success(await candidateResumeUrl(token, secret)); }
  catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AccessError("ACCESS_DENIED", "Reload this page and try again.", 403);
    const { token, secret } = await identity(request);
    await requireCapturePermission(token, secret);
    const reader = request.body?.getReader(), chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_RESUME_BYTES) { await reader.cancel(); throw new AccessError("ACCESS_DENIED", "Choose a PDF that is 10 MB or smaller.", 400); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    return success(await saveResume(token, secret, Buffer.concat(chunks, size)));
  } catch (error) { return apiError(error); }
}
