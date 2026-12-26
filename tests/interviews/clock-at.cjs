// Loaded into the app under test: while the file named by CLOCK_AT exists, its clock stands still at the
// time written there (milliseconds). A number with a sign moves the running clock by that much instead.
// Without the file it is the real time.
const { readFileSync } = require('node:fs');
const RealDate = Date;
const now = () => {
  let at; try { at = readFileSync(process.env.CLOCK_AT, 'utf8'); } catch { return RealDate.now(); }
  return /^[+-]/.test(at) ? RealDate.now() + Number(at) : Number(at) || RealDate.now();
};
globalThis.Date = new Proxy(RealDate, {
  construct: (target, args) => args.length ? new target(...args) : new target(now()),
  get: (target, name) => name === 'now' ? now : target[name],
});
