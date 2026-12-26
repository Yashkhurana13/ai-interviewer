import { database } from '../core/database';
import { AccessError } from '../core/errors';
import { enqueueInput, type Receipt } from './contracts';

const maximumAttempts = 5;
const leaseSeconds = 60;
// Not limited by attempts: a room left open after withdrawn consent, or personal data that the owner
// has said will be removed, is never given up on.
const unlimitedTypes = ['close_room', 'erase_candidate'];
type Claim = { id: string; type: string; claimToken: string };

export async function enqueue(input: unknown, store?: import('@/generated/prisma/client').Prisma.TransactionClient) {
  const data = enqueueInput.parse(input);
  // Empty-update Prisma upserts can perform a read then insert. Let Postgres
  // arbitrate simultaneous submissions through its unique constraint instead.
  const insert = async (tx: import('@/generated/prisma/client').Prisma.TransactionClient) => {
    await tx.job.createMany({ data: [data], skipDuplicates: true });
    return tx.job.findUniqueOrThrow({ where: { idempotencyKey: data.idempotencyKey } });
  };
  return store ? insert(store) : database().$transaction(insert);
}

// An epoch-aligned minute is a schedule period. Missed heartbeat periods need no replay.
// The database clock and unique key also coordinate multiple runner processes.
// dueAtUtc is stored rounded to the millisecond, so round now() the same way:
// otherwise a job inserted here can look due later than now() and be skipped.
export async function claim() {
  return database().$transaction(async tx => {
    await tx.$executeRaw`INSERT INTO jobs."Job" (type, "idempotencyKey")
      VALUES ('heartbeat', 'heartbeat:' || floor(extract(epoch FROM now()) / 60)::text)
      ON CONFLICT ("idempotencyKey") DO NOTHING`;
    await tx.$executeRaw`INSERT INTO jobs."Job" (type, "idempotencyKey")
      VALUES ('retention_sweep', 'retention_sweep:' || floor(extract(epoch FROM now()) / 86400)::text)
      ON CONFLICT ("idempotencyKey") DO NOTHING`;
    await tx.$executeRaw`INSERT INTO jobs."Job" (type, "idempotencyKey")
      VALUES ('no_show', 'no_show:' || floor(extract(epoch FROM now()) / 3600)::text)
      ON CONFLICT ("idempotencyKey") DO NOTHING`;
    await tx.$executeRaw`UPDATE jobs."Job" SET "jobStatus"='failed', "lastError"='attempt_limit'
      WHERE attempts >= ${maximumAttempts} AND type<>ALL(${unlimitedTypes}) AND
      ("jobStatus"='pending' OR ("jobStatus"='claimed' AND "claimExpiresAtUtc" <= now()))`;
    const rows = await tx.$queryRaw<Claim[]>`UPDATE jobs."Job" SET
      "jobStatus"='claimed', attempts=attempts+1, "claimToken"=uuidv7(),
      "claimExpiresAtUtc"=now() + ${leaseSeconds} * interval '1 second'
      WHERE id = (SELECT id FROM jobs."Job" WHERE (attempts < ${maximumAttempts} OR type=ANY(${unlimitedTypes})) AND
        (("jobStatus"='pending' AND "dueAtUtc"<=now()::timestamptz(3)) OR
         ("jobStatus"='claimed' AND "claimExpiresAtUtc"<=now()))
        ORDER BY "dueAtUtc", id FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING id, type, "claimToken"`;
    return rows[0] ?? null;
  });
}

export async function fail(receipt: Receipt) {
  // Store only a fixed error code: provider exceptions may contain personal inputs.
  const changed = await database().$executeRaw`UPDATE jobs."Job" SET
    "jobStatus"=CASE WHEN attempts >= ${maximumAttempts} AND type<>ALL(${unlimitedTypes}) THEN 'failed' ELSE 'pending' END,
    "dueAtUtc"=now() + LEAST(300, power(2, LEAST(attempts, 9))) * interval '1 second',
    "lastError"='handler_failed', "claimToken"=NULL, "claimExpiresAtUtc"=NULL
    WHERE id=${receipt.id}::uuid AND "claimToken"=${receipt.claimToken}::uuid
    AND "jobStatus"='claimed' AND "claimExpiresAtUtc">now()`;
  if (!changed) throw new AccessError('ACCESS_DENIED', 'This job claim has expired. Poll for work again.', 409);
}

export async function heartbeat(receipt: Receipt) {
  // Completion and the handler's effect share one transaction. Later endpoints must do
  // the same, or use their owning service's idempotency key for external effects.
  await database().$transaction(async tx => {
    const rows = await tx.$queryRaw<{ jobStatus: string; valid: boolean }[]>`
      SELECT "jobStatus", "claimExpiresAtUtc">now() AS valid FROM jobs."Job"
      WHERE id=${receipt.id}::uuid AND "claimToken"=${receipt.claimToken}::uuid
      AND type='heartbeat' FOR UPDATE`;
    const job = rows[0];
    if (!job || (job.jobStatus !== 'completed' && (job.jobStatus !== 'claimed' || !job.valid)))
      throw new AccessError('ACCESS_DENIED', 'This job claim has expired. Poll for work again.', 409);
    if (job.jobStatus === 'completed') return;
    await tx.job.update({ where: { id: receipt.id }, data: { jobStatus: 'completed', lastError: null } });
  });
}

// A handler holds the row lock so reclaimed leases cannot commit stale work.
export async function perform(receipt: Receipt, type: string,
  handler: (tx: import('@/generated/prisma/client').Prisma.TransactionClient, payload: unknown) => Promise<void>) {
  return database().$transaction(async tx => {
    const rows = await tx.$queryRaw<{ payload: unknown; jobStatus: string; valid: boolean }[]>`
      SELECT payload, "jobStatus", "claimExpiresAtUtc">now() AS valid FROM jobs."Job"
      WHERE id=${receipt.id}::uuid AND "claimToken"=${receipt.claimToken}::uuid AND type=${type} FOR UPDATE`;
    const job = rows[0];
    if (!job || (job.jobStatus !== 'completed' && (job.jobStatus !== 'claimed' || !job.valid)))
      throw new AccessError('ACCESS_DENIED', 'This job claim has expired. Poll for work again.', 409);
    if (job.jobStatus === 'completed') return;
    await handler(tx, job.payload);
    await tx.job.update({ where: { id: receipt.id }, data: { jobStatus: 'completed', lastError: null } });
  }, { timeout: 55_000 });
}

// For a handler that works outside the web service (joining recording files on the runner's disk):
// checks the claim, gives it the time that work needs and returns the payload without completing the job.
export async function holdClaim(receipt: Receipt, type: string, seconds: number) {
  const rows = await database().$queryRaw<{ payload: unknown }[]>`UPDATE jobs."Job"
    SET "claimExpiresAtUtc"=now() + ${seconds} * interval '1 second'
    WHERE id=${receipt.id}::uuid AND "claimToken"=${receipt.claimToken}::uuid AND type=${type}
    AND "jobStatus"='claimed' AND "claimExpiresAtUtc">now() RETURNING payload`;
  if (!rows[0]) throw new AccessError('ACCESS_DENIED', 'This job claim has expired. Poll for work again.', 409);
  return rows[0].payload;
}

// True when the job with this key has used every attempt and will not run again.
export async function jobGaveUp(idempotencyKey: string) { return (await jobsGaveUp([idempotencyKey])).has(idempotencyKey); }
export async function jobsGaveUp(idempotencyKeys: string[]) {
  const jobs = await database().job.findMany({ where: { idempotencyKey: { in: idempotencyKeys }, jobStatus: "failed" }, select: { idempotencyKey: true } });
  return new Set(jobs.map(job => job.idempotencyKey));
}

// Privacy: removes every job that names one of these interviews or emails. One that a runner is working on now
// could still write a file, so the caller is told to wait and try again.
export async function eraseJobs(named: 'sessionId' | 'deliveryId', ids: string[], tx: import('@/generated/prisma/client').Prisma.TransactionClient) {
  const busy = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM jobs."Job" WHERE payload->>${named}=ANY(${ids})
    AND "jobStatus"='claimed' AND "claimExpiresAtUtc">now()`;
  if (busy.length) throw new AccessError('ACCESS_DENIED', 'A job for this candidate is still running. Try again shortly.', 409);
  await tx.$executeRaw`DELETE FROM jobs."Job" WHERE payload->>${named}=ANY(${ids})`;
}
