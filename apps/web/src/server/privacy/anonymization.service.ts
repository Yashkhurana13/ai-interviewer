import { z } from "zod";
import { roleCandidates } from "@/server/candidates/closing.service";
import { database } from "@/server/core/database";
import type { requirePrincipal } from "@/server/core/principal";
import { closeInterviewRooms } from "@/server/interviews/end.service";
import { closeRole } from "@/server/roles/service";
import { queueErase, requireAdmin } from "./deletion.service";

export const closeInput = z.strictObject({ confirm: z.literal("close") });

// Closing a role ends every candidate's access at once and queues one job per candidate. Each job
// closes a live room and removes the recording, resume, plan, transcript text, quotes and summary;
// the end status, times and scores stay under the name "Anonymous candidate". The role and its
// approved plan versions stay as they are. Calling again reports how many candidates are still in work.
export async function closeRoleAndAnonymise(principal: Awaited<ReturnType<typeof requirePrincipal>>, roleId: string) {
  requireAdmin(principal);
  const organisationId = principal.organisation.id;
  const work = await database().$transaction(async tx => {
    if (!await closeRole(principal, roleId, tx)) return null;
    const candidates = await roleCandidates(organisationId, roleId, tx);
    let waiting = 0;
    for (const candidate of candidates) if (!await queueErase(tx, organisationId, candidate.id, true)) waiting++;
    return { waiting, candidates: candidates.length, sessionIds: candidates.flatMap(candidate => candidate.sessionIds) };
  });
  if (!work) return null;
  if (work.waiting) await closeInterviewRooms(organisationId, work.sessionIds).catch(() => {});
  return { roleId, status: "closed", candidates: work.candidates, anonymised: work.candidates - work.waiting };
}
