import type { Prisma } from '@/generated/prisma/client';
import { retentionDays } from '@/server/jobs/config';
import { purgeExpiredLinks } from '@/server/email/delivery.service';
import { expireResumes } from '@/server/candidates/resume.service';
import { expireRecordings } from '@/server/recordings/recording.service';
import { eraseExpiredResults } from '@/server/interviews/end.service';
import { eraseScorecards } from '@/server/scoring/scoring.service';
import { eraseExpiredPlans, eraseSessionPlan } from '@/server/plans/interview-plan.service';

export async function retentionSweep(tx: Prisma.TransactionClient) {
  const cutoff = new Date(Date.now() - retentionDays() * 86400_000);
  await expireResumes(cutoff, tx, async (organisationId, sessionId) => {
    await eraseSessionPlan(organisationId, sessionId, tx);
  });
  await eraseExpiredPlans(tx);
  await purgeExpiredLinks(tx);
  await expireRecordings(cutoff, tx);
  // A scorecard quotes its transcript, so it goes with it however recently it was written.
  await eraseScorecards(await eraseExpiredResults(cutoff, tx), tx);
}
