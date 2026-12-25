import { requireWorker } from '@/server/jobs/config';
import { emptyInput, receiptInput } from '@/server/jobs/contracts';
import { closeWithdrawnRoom } from '@/server/interviews/interview.service';
import { endWatchdog, noShow } from '@/server/interviews/end.service';
import { buildInterviewPlan } from '@/server/plans/interview-plan.service';
import { composeInvitationEmail } from '@/server/candidates/invitations.service';
import { sendQueuedEmail } from '@/server/email/delivery.service';
import { eraseCandidate } from '@/server/privacy/deletion.service';
import { retentionSweep } from '@/server/privacy/retention.service';
import { stitchInput } from '@/server/recordings/recording.contract';
import { saveStitchResult, stitchPlan } from '@/server/recordings/recording.service';
import { scoreInterview } from '@/server/scoring/scoring.service';
import { warmStart } from '@/server/interviews/warm-start.service';
import { composeConfirmationEmail, composeReminderEmail } from '@/server/scheduling/booking.service';
import { claim, fail, heartbeat, perform } from '@/server/jobs/service';
import { apiError } from '@/server/core/errors';

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  try {
    requireWorker(request);
    const { action } = await context.params;
    if (!['claim', 'fail', 'heartbeat', 'build_plan', 'retention_sweep', 'close_room', 'stitch_recording', 'end_watchdog', 'no_show', 'score_interview', 'erase_candidate', 'send_invite', 'send_booking_confirmation', 'send_reminder', 'warm_start'].includes(action)) return Response.json({ error: { message: 'Unknown job endpoint.' } }, { status: 404 });
    let body: unknown;
    try { body = await request.json(); } catch { return invalidInput(); }
    const parsed = (action === 'claim' ? emptyInput : action === 'stitch_recording' ? stitchInput : receiptInput).safeParse(body);
    if (!parsed.success) return invalidInput();
    if (action === 'stitch_recording') {
      // Two calls: the first gives the runner its files, the second stores what it made.
      const { result, ...receipt } = stitchInput.parse(parsed.data);
      const data = result ? await perform(receipt, action, (tx, payload) => saveStitchResult(tx, payload, result)) : await stitchPlan(receipt);
      return Response.json({ success: true, data: data ?? null, error: null }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const handlers = { build_plan: buildInterviewPlan, retention_sweep: retentionSweep, close_room: closeWithdrawnRoom, end_watchdog: endWatchdog, no_show: noShow, score_interview: scoreInterview, erase_candidate: eraseCandidate,
      send_invite: (tx: Parameters<typeof eraseCandidate>[0], payload: unknown) => sendQueuedEmail(tx, payload, facts => composeInvitationEmail(facts, tx)),
      send_booking_confirmation: (tx: Parameters<typeof eraseCandidate>[0], payload: unknown) => sendQueuedEmail(tx, payload, facts => composeConfirmationEmail(facts, tx)),
      send_reminder: (tx: Parameters<typeof eraseCandidate>[0], payload: unknown) => sendQueuedEmail(tx, payload, facts => composeReminderEmail(facts, tx)), warm_start: warmStart };
    const data = action === 'claim' ? await claim() : await (Object.hasOwn(handlers, action)
      ? perform(receiptInput.parse(parsed.data), action, handlers[action as keyof typeof handlers])
      : (action === 'heartbeat' ? heartbeat : fail)(receiptInput.parse(parsed.data)));
    return Response.json({ success: true, data: data ?? null, error: null }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return apiError(error); }
}
function invalidInput() {
  return Response.json({ success: false, data: null, error: { code: 'INVALID_INPUT', message: 'Send a valid job claim and try again.' } }, { status: 400 });
}
