# Booking invitation email: evidence

Part SCHED/T1. Screens S1 (add a candidate) and S6 (invitation email).

## What is proved by automated tests

| Claim | Test |
|---|---|
| Adding a candidate queues one email; a repeated request adds nobody and emails nobody | `tests/candidates/invitations.test.ts` |
| The emailed link is the one that admits the candidate; the link is not in the reply, the queue, the recruiter's list or (readable) the delivery log | `tests/candidates/invitations.test.ts` |
| Mail service down: three tries, then "Not sent"; Retry sends the same link once | `tests/email/delivery.test.ts` |
| A lost reply from the mail service does not send a second email | `tests/email/delivery.test.ts` |
| A refused address is not retried by itself; an expired or replaced link is never sent | `tests/email/delivery.test.ts` |
| The stored link is removed on expiry (daily sweep) and on deletion, and a waiting send then emails nobody | `tests/email/delivery.test.ts`, `tests/privacy/deletion.test.ts` |
| S1 in the browser: validation, Queued, Not sent with reason and Retry, Sent, keyboard, both themes, axe, no overflow at 375 and 390, opening the emailed link | `e2e/specs/invitations.spec.ts` |

In these tests the mail service is a stand-in (`e2e/fixtures/mail.mjs`) that answers as Resend's
`POST /emails` does. No test sends real email.

## Compared with the approved captures

- S1 (`docs/design/SCHED/S1-AddCandidate-*.png`): the form, its two field errors, the email status
  badge with time, "Sending now", the reason and Retry, "Not booked yet" and the note under the table
  follow the captures. The test attaches light and dark screenshots of the validation and list states.
- Differences, on purpose: the table keeps the prototype's interview, score and "New link" columns,
  because scorecards are reached from them; "Interview plan" / "View plan" arrives with part T3 and
  the booked time with part T2.
- S6 (`docs/design/SCHED/S6-Emails-*.png`), invitation only: heading, greeting by first name, the two
  paragraphs, one "Pick a time" button, the full link as text, the expiry in local time and UTC, and
  the footer naming the organisation and the reply address. The sentence "in the next 14 days" reads
  "before the link expires", because the booking window is set in part T2.

## Still to do: a real inbox (needs the owner's Resend account)

Not done. It needs `RESEND_API_KEY`, a verified `RESEND_FROM` sender, `INTERVIEW_REPLY_TO` and
`EMAIL_DELIVERY_KEY` in the environment, and an inbox we control.

1. Add a candidate with the controlled inbox's address.
2. Run the job runner. The row shows Sent with a time.
3. In the inbox: sender and reply address are right, the button and the text link open the
   candidate's page, the expiry time is right in India time and UTC.
4. Record here only the date and whether each check passed. The email holds a working link and a private
   address, so keep its text, any screenshot of it and the receipt out of this repository.
