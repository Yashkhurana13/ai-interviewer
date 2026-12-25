// Loaded into the app under test: while the file named by CLOCK_AT exists, its clock stands still at the
// time written there (milliseconds). Without the file it is the real time.
const { readFileSync } = require('node:fs');
const RealDate = Date;
const now = () => { try { return Number(readFileSync(process.env.CLOCK_AT, 'utf8')) || RealDate.now(); } catch { return RealDate.now(); } };
globalThis.Date = new Proxy(RealDate, {
  construct: (target, args) => args.length ? new target(...args) : new target(now()),
  get: (target, name) => name === 'now' ? now : target[name],
});
