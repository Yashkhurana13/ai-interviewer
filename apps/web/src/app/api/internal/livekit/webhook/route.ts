import { apiError } from "@/server/core/errors";
import { readRoomEvent } from "@/server/providers/livekit.provider";
import { handleRoomEvent } from "@/server/recordings/recording.service";

// LiveKit signs each report with the server's API secret. Nothing else may post here.
export async function POST(request: Request) {
  try {
    const event = await readRoomEvent(await request.text(), request.headers.get("authorization") ?? undefined);
    if (!event) return Response.json({ success: false, data: null,
      error: { code: "ACCESS_DENIED", message: "This report is not signed by the interview room server." } }, { status: 401 });
    await handleRoomEvent(event);
    return Response.json({ success: true, data: null, error: null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
