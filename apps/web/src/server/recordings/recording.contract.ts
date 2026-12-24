import { z } from "zod";
import { receiptInput } from "@/server/jobs/contracts";

export const stitchJob = z.strictObject({ organisationId: z.uuid(), sessionId: z.uuid() });

const longestRecordingSeconds = 6 * 60 * 60;
const seconds = z.number().int().min(0).max(longestRecordingSeconds);
// What the runner reports after it tried to join the segment files.
export const stitchResult = z.strictObject({
  recordingStatus: z.enum(["stitched", "segments_only"]),
  durationSeconds: seconds,
  // Each silence between two connections: where it falls in the joined file, and how long it was.
  gaps: z.array(z.strictObject({ afterSeconds: seconds, seconds })).max(100),
});
export const stitchInput = receiptInput.extend({ result: stitchResult.optional() });
export type StitchResult = z.infer<typeof stitchResult>;
