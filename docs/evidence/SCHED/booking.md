# Booking a time: evidence

Part SCHED/T2. Screens S4 (book a time), S3 (consent with the booked time) and S6 (confirmation email).

## What is proved by automated tests

| Claim | Test |
|---|---|
| Start times lie on the grid, the whole interview fits in the working day, and clock changes neither lose nor double a time | `tests/scheduling/booking.test.ts` |
| One more interview fits only while fewer than the capacity run at the same moment, counted at the peak, with the gap after each interview | `tests/scheduling/booking.test.ts` |
| Simultaneous requests over HTTP never book more than the capacity, at 1 and at 2 | `tests/scheduling/booking.test.ts` |
| A repeated request returns the booking it made, even when the first reply and its cookie were lost; after consent it no longer lets another browser in | `tests/scheduling/booking.test.ts` |
| One active booking per candidate; the booked start, end and stated length never change, also when the role's length does | `tests/scheduling/booking.test.ts` |
| An emailed link opens nothing until a time is booked, lasts at least until the interview ends, and does not open the call before the start | `tests/scheduling/booking.test.ts` |
| A booked candidate agrees, uploads a resume and joins three minutes late with the booked end | `tests/interviews/admission.test.ts` |
| The confirmation shows local time and UTC with a working link; the reminder, room, no-show and end jobs are saved with exact due times and without the link | `tests/email/confirmation.test.ts` |
| When the confirmation cannot be sent, the booking stays and the page says so | `tests/email/confirmation.test.ts` |
| The journey in a New York browser: loading, validation, zone search, next week, taken time, lost connection, booked, reload, consent with the time, no free times, unknown and expired links; keyboard, both themes, axe, 375, 390 and 768 | `e2e/specs/booking.spec.ts` |

The mail service is a stand-in. "No free times" replaces the server's answer in the browser.

## Compared with the approved captures

- S4 (`docs/design/SCHED/S4-Booking-*.png`): the step bar, zone card, seven days at a time, start-time
  grid, summary, taken-time alert, no-free-times, booked, unknown-link and expired-link states follow the captures.
- Differences, on purpose: all UI uses the app's existing components. The header shows the product name
  as the prototype does. Days are counted from today in the zone shown. When the clocks go back, a time that
  comes twice also shows its offset.
- The zone control opens a search instead of the capture's plain list: the full list has over 400 entries.

The screens were approved before this part was built: `docs/design/SCHED/SCREENS.md` line 3 has the owner's dated sign-off.

## Not done yet

- The reminder and the room preparation are saved but wait for their handlers (part T4).
- The wait page and missed booked interviews come in part T5.
- A confirmation in a real inbox needs the owner's Resend account, with the steps in `email.md`.
