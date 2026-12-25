// Loaded into the app under test: its clock runs five seconds ahead of the database's.
const RealDate = Date, ahead = 5000;
globalThis.Date = class Date extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + ahead); }
  static now() { return RealDate.now() + ahead; }
};
