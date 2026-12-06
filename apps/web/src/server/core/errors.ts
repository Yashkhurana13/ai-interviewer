export class AccessError extends Error {
  constructor(public code: "SIGN_IN_REQUIRED" | "ACCESS_DENIED", message: string, public status: number) { super(message); }
}
export function apiError(error: unknown) {
  const errorId = crypto.randomUUID();
  const known = error instanceof AccessError;
  if (!known) console.error(JSON.stringify({ event: "request_failed", errorId }));
  return Response.json({ success: false, data: null, error: {
    code: known ? error.code : "SERVICE_UNAVAILABLE",
    message: known ? error.message : "We could not check your access. Try again shortly.", details: null, errorId,
  } }, { status: known ? error.status : 503, headers: { "Cache-Control": "no-store" } });
}
