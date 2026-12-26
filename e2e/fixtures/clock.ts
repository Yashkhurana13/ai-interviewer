import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test as base, expect } from './room';

const minute = 60_000, step = 5 * minute, notice = 15 * minute, length = 15 * minute;
// The app under test with a clock that can run behind, so a real booking or link is old when it is used and
// no saved time is edited. It starts eight days behind and only ever moves forward, as real time does.
// LiveKit and the interviewer always have the real time.
function appClock() {
  const folder = mkdtempSync(join(tmpdir(), 'clock-')), file = join(folder, 'at');
  const behind = (milliseconds: number) => writeFileSync(file, `-${Math.round(milliseconds)}`);
  behind(8 * 86_400_000);
  // Times are offered every 5 minutes for the two hours around now. One of them ends 8 minutes from now, about
  // 4 minutes after the booking, so the call reaches its booked end without a long wait. No interview runs past
  // midnight, so the day is counted in a zone where midnight is hours away.
  const kolkata = [22, 23, 0, 1].includes(new Date().getUTCHours()), zone = kolkata ? 'Asia/Kolkata' : 'UTC';
  const grid = Math.floor((Date.now() + 8 * minute) / minute) * minute, wall = (at: number) => new Date(at + (kolkata ? 330 * minute : 0)).toISOString().slice(11, 16);
  return {
    zone, env: { CLOCK_AT: file, NODE_OPTIONS: `--require "${resolve('tests/interviews/clock-at.cjs')}"`,
      SLOT_STEP_MINUTES: '5', SLOT_MIN_NOTICE_MINUTES: '15', SLOT_HORIZON_DAYS: '1', SLOT_HOURS: `${wall(grid - 60 * minute)}-${wall(grid + 60 * minute)}`, SLOT_TIME_ZONE: zone },
    behind, real: () => rmSync(file, { force: true }),
    // Right before a booking: for 3 minutes the first time on offer is then one that really ends in 4 to 9 minutes.
    offering: () => {
      const end = Math.ceil((Date.now() + 4 * minute - grid) / step) * step + grid, start = end - length;
      behind(Date.now() - (start - notice - 3 * minute));
      return { start, end };
    },
    dispose: () => rmSync(folder, { recursive: true, force: true }),
  };
}
export const test = base.extend<{}, { clock: ReturnType<typeof appClock> }>({
  clock: [async ({}, use) => { const clock = appClock(); try { await use(clock); } finally { clock.dispose(); } }, { scope: 'worker' }],
  appEnv: [async ({ appEnv, clock }, use) => { await use({ ...appEnv, ...clock.env }); }, { scope: 'worker' }],
});
export { expect };
