import { z } from 'zod';
export const emptyInput = z.strictObject({});
export const receiptInput = z.strictObject({ id: z.uuid(), claimToken: z.uuid() });
export const enqueueInput = z.strictObject({
  type: z.string().regex(/^[a-z][a-z0-9_]{0,99}$/),
  idempotencyKey: z.string().min(1).max(200),
  payload: z.record(z.string(), z.json()).default({}),
  dueAtUtc: z.date().optional(),
});
export type Receipt = z.infer<typeof receiptInput>;
