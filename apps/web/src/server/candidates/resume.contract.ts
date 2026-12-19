import { z } from "zod";
import { invitationToken } from "./candidate.contract";
export const resumeQuery = z.strictObject({ token: invitationToken });
export const resumePath = z.strictObject({ roleId: z.uuid(), candidateId: z.uuid() });
