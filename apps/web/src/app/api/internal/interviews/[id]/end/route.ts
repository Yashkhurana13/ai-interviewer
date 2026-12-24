import { readBody } from "@/server/core/body";
import { apiError } from "@/server/core/errors";
import { acceptEndPush, authenticateEndPush } from "@/server/interviews/end.service";

// The interviewer's end push. Its only credential is the token made for this one interview,
// which is checked before the body is read.
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const interview = await authenticateEndPush(id, /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1]);
    // A 45-minute transcript is well under this; anything larger is not an interview.
    const text = await readBody(request, 2_000_000);
    let body: unknown = null;
    if (text !== null) try { body = JSON.parse(text); } catch { /* Refused below with the other invalid bodies. */ }
    return Response.json({ success: true, data: await acceptEndPush(interview, body), error: null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
