import type { Prisma } from '@/generated/prisma/client';
import { retentionDays } from '@/server/jobs/config';
import { expireResumes } from '@/server/candidates/resume.service';
import { expireRecordings } from '@/server/recordings/recording.service';
import { eraseExpiredResults } from '@/server/interviews/end.service';
import { eraseExpiredScorecards } from '@/server/scoring/scoring.service';
import { eraseExpiredPlans, eraseSessionPlan } from '@/server/plans/interview-plan.service';

export async function retentionSweep(tx: Prisma.TransactionClient) {
  const cutoff = new Date(Date.now() - retentionDays() * 86400_000);
  await expireResumes(cutoff, tx, async (organisationId, sessionId) => {
    await eraseSessionPlan(organisationId, sessionId, tx);
  });
  await eraseExpiredPlans(tx);
  await expireRecordings(cutoff, tx);
  await eraseExpiredResults(cutoff, tx);
  await eraseExpiredScorecards(cutoff, tx);
}
