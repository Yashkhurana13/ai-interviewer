import { requirePrincipal } from "@/server/core/principal";
import { apiError } from "@/server/core/errors";
export async function GET() {
  try { return Response.json({ success: true, data: await requirePrincipal(), error: null }, { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return apiError(error); }
}
