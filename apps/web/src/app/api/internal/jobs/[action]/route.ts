import { requireWorker } from '@/server/jobs/config';
import { emptyInput, receiptInput } from '@/server/jobs/contracts';
import { claim, fail, heartbeat } from '@/server/jobs/service';
import { apiError } from '@/server/core/errors';

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  try {
    requireWorker(request);
    const { action } = await context.params;
    if (!['claim', 'fail', 'heartbeat'].includes(action)) return Response.json({ error: { message: 'Unknown job endpoint.' } }, { status: 404 });
    let body: unknown;
    try { body = await request.json(); } catch { return invalidInput(); }
    const parsed = (action === 'claim' ? emptyInput : receiptInput).safeParse(body);
    if (!parsed.success) return invalidInput();
    const data = action === 'claim' ? await claim() : await (action === 'heartbeat' ? heartbeat : fail)(receiptInput.parse(parsed.data));
    return Response.json({ success: true, data: data ?? null, error: null }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return apiError(error); }
}
function invalidInput() {
  return Response.json({ success: false, data: null, error: { code: 'INVALID_INPUT', message: 'Send a valid job claim and try again.' } }, { status: 400 });
}
