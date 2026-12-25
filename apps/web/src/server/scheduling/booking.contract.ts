import { z } from "zod";
import { ianaZone } from "@/server/core/time-zone";
import { invitationToken } from "@/server/candidates/candidate.contract";

export const bookingInput = z.strictObject({ token: invitationToken,
  start: z.iso.datetime({ message: "Pick a start time first." }).transform(value => new Date(value)), timeZone: ianaZone });
export const candidateLink = z.strictObject({ token: invitationToken });
const instant = z.iso.datetime({ message: "Send a UTC time such as 2026-12-10T09:30:00Z." }).transform(value => new Date(value));
export const slotsQuery = z.strictObject({ token: invitationToken, from: instant.optional(), to: instant.optional() })
  .refine(value => !value.from || !value.to || value.from < value.to, { path: ["to"], message: "The end must be after the start." });
