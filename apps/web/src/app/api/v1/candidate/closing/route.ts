import { cookies } from "next/headers";
import { AccessError, apiError } from "@/server/core/errors";
import { readBody } from "@/server/core/body";
import { closingInput } from "@/server/candidates/candidate.contract";
import { saveClosing } from "@/server/candidates/closing.service";
import { admissionCookie } from "@/server/candidates/invitations.service";

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AccessError("ACCESS_DENIED", "Reload this page and try again.", 403);
    const text = await readBody(request, 4096);
    let input;
    try { input = text !== null && closingInput.safeParse(JSON.parse(text)); } catch { /* Invalid JSON uses the same useful response. */ }
    if (!input || !input.success) throw new AccessError("ACCESS_DENIED", "Choose a number from 1 to 5 and try again.", 400);
    const secret = (await cookies()).get(admissionCookie(input.data.token.split(".")[0]))?.value;
    return Response.json({ success: true, data: await saveClosing(input.data, secret), error: null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
