import { cookies } from "next/headers";
import { apiError } from "@/server/core/errors";
import { admissionCookie } from "@/server/candidates/invitations.service";
import { slotsQuery } from "@/server/scheduling/booking.contract";
import { freeStarts } from "@/server/scheduling/booking.service";

const headers = { "Cache-Control": "no-store" };
export async function GET(request: Request) {
  try {
    const query = slotsQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    const fieldErrors = query.success ? [] : query.error.issues.map(issue => ({ field: String(issue.path[0] ?? "query"), reason: issue.message }));
    if (!query.success) return Response.json({ success: false, data: null, error: { code: "INVALID_INPUT", message: "Use your invite link to see the free times.",
      details: { fieldErrors }, errorId: crypto.randomUUID() } }, { status: 400, headers });
    const { token, from, to } = query.data, secret = (await cookies()).get(admissionCookie(token.split(".")[0]))?.value;
    return Response.json({ success: true, data: { starts: (await freeStarts(token, secret, from, to)).map(start => start.toISOString()) }, error: null }, { headers });
  } catch (error) { return apiError(error); }
}
