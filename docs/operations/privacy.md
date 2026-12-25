# Privacy operations

Two operations remove a volunteer's personal data before the 90-day retention date. Both are for the owner (an organisation admin), both need an explicit confirmation, and neither can be undone. Test them on disposable data first.

## Before you start

- The app and the job runner must be running. The job runner does the removal.
- Set `APP_URL` to the address of the app and `OWNER_EMAIL` to the owner's sign-in email.
- The command reads the owner's password from a pipe, so it does not appear in the command line or the shell history:

```bash
read -rs owner_password
```

Each command below starts with `printf '%s' "$owner_password" |`.

## Carry out a deletion request

A volunteer asks for deletion on the closing screen, or by writing to the owner contact shown there.

1. List the open requests. Each entry has the candidate id, the name, the role id and the time of the request.

```bash
printf '%s' "$owner_password" | npx tsx scripts/privacy.ts requests
```

2. Delete the candidate's data. Without `--confirm` the command sends nothing.

```bash
printf '%s' "$owner_password" | npx tsx scripts/privacy.ts delete <candidateId> --confirm
```

3. The answer is `"status": "deleting"`. Run the same command again until it is `"status": "deleted"`.

What happens at once: the candidate's links and browser session stop working, a live interview room is closed, and the interviewer's saved copy of a live call is refused, which makes the interviewer discard its backup file.

What the job then removes: the recording files and their records, the resume file and its text, the per-candidate interview plan, the transcript, the scorecard, the consent record, the closing answers, queued jobs for those interviews, the record of booking emails with its stored link, and the name and email. A booking email still waiting to be sent is not sent. The candidate no longer appears in the app. One row stays with the name "Deleted candidate", who deleted it and when.

## Close a role

```bash
printf '%s' "$owner_password" | npx tsx scripts/privacy.ts close-role <roleId> --confirm
```

The answer shows `candidates` and `anonymised`. Run the same command again until the two numbers are equal.

What happens at once: the role is closed, every candidate link for it stops working, no new link can be made, and live rooms are closed.

What the job then does for each candidate: it removes the recording, the resume, the per-candidate plan, the consent record, the record of booking emails with its stored link, and all free text (the transcript, the quotes, the scorer's reasons and summary, and the topic notes). Free text cannot be made anonymous safely, so it is erased. What stays is anonymous: the end status, the times, the scores and the recommendation, under the name "Anonymous candidate". The role, its history and its approved plan versions stay unchanged. A closed role cannot be opened again.

## If it does not finish

The job is tried again until it succeeds; it is never given up. It waits in these cases:

- A recording file is still being written. It finishes a few seconds after the room closes.
- Another job for the same interview is running, for example a recording join. Its claim ends within 15 minutes.
- Storage or the room server cannot be reached.

The wait between tries grows to at most five minutes. If the status does not change after 30 minutes, check that the job runner, storage and the room server are running. No step needs a manual database change.

## The same operations over HTTP

The command calls these addresses as the signed-in owner. A caller who is not an admin gets 403, and a call without the confirmation word gets 400 and changes nothing.

| Operation | Call | Body |
| --- | --- | --- |
| List open requests | `GET /api/v1/admin/privacy/deletions` | none |
| Delete a candidate's data | `POST /api/v1/admin/privacy/deletions` | `{ "candidateId": "<id>", "confirm": "delete" }` |
| Close a role | `POST /api/v1/roles/<roleId>/close` | `{ "confirm": "close" }` |
