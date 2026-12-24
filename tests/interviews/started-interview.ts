import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { livekitServer } from '../../e2e/fixtures/livekit';
import { planningFixture } from '../plans/planning-fixture';
import { interviewPlan } from '../plans/fixture';

// A real app, Postgres, storage and LiveKit, with helpers to start interviews and act as their interviewer.
export async function interviewFixture() {
  const livekit = await livekitServer();
  let fixture: Awaited<ReturnType<typeof planningFixture>>;
  try { fixture = await planningFixture(interviewPlan); await fixture.restart(livekit.env); }
  catch (error) { livekit.dispose(); throw error; }
  const query = async (sql: string, values: unknown[] = []) => (await fixture.database.query(sql, values)).rows;
  const post = (path: string, body: unknown, headers: Record<string, string>) => fetch(fixture.baseURL + path, {
    method: 'POST', headers: { Origin: fixture.baseURL, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  type Who = Awaited<ReturnType<typeof fixture.upload>>;
  const candidate = (who: Who, path: 'session' | 'closing', body: Record<string, unknown>, cookie = who.cookie) =>
    post(`/api/v1/candidate/${path}`, { token: who.token, ...body }, { Cookie: cookie });
  // Each ended interview queues its recording join. These tests run no recorder, so that job cannot
  // finish here; it is held back wherever queued jobs are run. segments.test.ts owns it.
  const holdRecordingJoins = () => query(`UPDATE jobs."Job" SET "dueAtUtc"=now()+interval '1 hour', "claimExpiresAtUtc"=CASE WHEN "jobStatus"='claimed' THEN now()+interval '1 hour' END
    WHERE type='stitch_recording' AND "jobStatus" IN ('pending', 'claimed')`);
  return { ...fixture, livekit, query, candidate, holdRecordingJoins,
    get baseURL() { return fixture.baseURL; },
    session: async (id: string) => (await query('SELECT * FROM candidates."InterviewSession" WHERE id=$1', [id]))[0],
    result: async (id: string) => (await query('SELECT * FROM interviews."InterviewResult" WHERE "sessionId"=$1', [id]))[0],
    rooms: async (id: string) => (await livekit.rooms.listRooms([`int-${id}`])).length,
    // A candidate who has joined: the interviewer's token comes from the dispatch, as it does for the real worker.
    async start() {
      const who = await fixture.upload();
      await holdRecordingJoins();
      assert.equal((await fixture.job('build_plan', await fixture.claim('build_plan'))).status, 200);
      const joined = await candidate(who, 'session', { action: 'join' });
      assert.equal(joined.status, 200, await joined.clone().text());
      const [sent] = (await livekit.dispatches.listDispatch(`int-${who.sessionId}`)).filter(item => item.agentName === 'interviewer');
      return { ...who, agentToken: JSON.parse(sent.metadata).agentToken as string, endAtUtc: (await joined.json()).data.endAtUtc as string };
    },
    // contracts/fixtures/end-push.json for this session, as the interviewer would send it.
    body(sessionId: string, change: Record<string, unknown> = {}) {
      return { ...JSON.parse(readFileSync('contracts/fixtures/end-push.json', 'utf8')), sessionId, ...change };
    },
    push: (sessionId: string, token: string | undefined, body: unknown) =>
      post(`/api/internal/interviews/${sessionId}/end`, body, token === undefined ? {} : { Authorization: `Bearer ${token}` }),
    async stop() { await fixture.stop(); livekit.dispose(); },
  };
}
