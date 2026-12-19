import { signOut } from "@/server/core/auth";
import { configuration } from "@/server/core/config";
import { apiError, AccessError } from "@/server/core/errors";

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(configuration().AUTH_URL).origin) throw new AccessError("ACCESS_DENIED", "Reload this page and try again.", 403);
    await signOut();
    return Response.json({ success: true, data: null, error: null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
