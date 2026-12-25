import { cookies } from "next/headers";
import { AccessError, apiError } from "@/server/core/errors";
import { admissionCookie } from "@/server/candidates/invitations.service";
import { candidateLink } from "@/server/scheduling/booking.contract";
import { candidateOverview } from "@/server/scheduling/booking.service";

export async function GET(request: Request) {
  try {
    const query = candidateLink.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!query.success) throw new AccessError("ACCESS_DENIED", "Use your invite link to see your interview.", 400);
    const { token } = query.data, secret = (await cookies()).get(admissionCookie(token.split(".")[0]))?.value;
    return Response.json({ success: true, data: await candidateOverview(token, secret), error: null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
