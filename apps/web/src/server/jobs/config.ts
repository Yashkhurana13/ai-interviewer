import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { AccessError } from '../core/errors';
const config = z.object({ JOB_WORKER_SECRET: z.string().min(32) });
export function requireWorker(request: Request) {
  const secret = config.parse(process.env).JOB_WORKER_SECRET;
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied))
    throw new AccessError('ACCESS_DENIED', 'Worker access was refused. Check the worker secret.', 403);
}

export function retentionDays() {
  return z.coerce.number().int().min(1).max(3650).parse(process.env.RETENTION_DAYS ?? 90);
}
