import { apiError } from "@/server/core/errors";
import { acceptEndPush } from "@/server/interviews/end.service";

// The interviewer's end push. Its only credential is the token made for this one interview.
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
    const text = await request.text();
    let body: unknown = null;
    // A 45-minute transcript is well under this; anything larger is not an interview.
    if (text.length <= 2_000_000) try { body = JSON.parse(text); } catch { /* Refused below with the other invalid bodies. */ }
    return Response.json({ success: true, data: await acceptEndPush(id, token, body), error: null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
