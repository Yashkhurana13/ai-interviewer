# Screenly

This unpublished prototype uses one owner account from the environment. The owner signs in with email and password, then manages roles. There is no public signup or Google sign-in. Candidate interviews follow in later parts.

Use Node 22.12 or newer and Docker. From the repository root:

```sh
npm ci
cp .env.example .env
```

Edit `.env`. Set the organisation name, its UUID and `OWNER_EMAIL`. Use a long random `AUTH_SECRET`, for example the output of `openssl rand -base64 48`. Keep this file private. The example values are for local use only.

Create a password hash with the script below. It reads the password from standard input and prints only an Argon2id hash. The hidden prompt keeps the password out of shell history. Do not pass a password as a command argument. Use `printf`, which adds no newline.

```sh
printf 'Owner password: '
read -r -s owner_password
printf '\n'
printf '%s' "$owner_password" | node scripts/hash-password.mjs
unset owner_password
```

Copy the full hash into `OWNER_PASSWORD_HASH` in `.env`, with **single quotes** around it. The quotes keep each dollar sign unchanged. The app stores no password in Postgres. To change the password, replace the hash and restart the app. Change `AUTH_SECRET` too if all active sessions must end. To change the owner email, update the environment and run the seed again.

For a hosted demo, set `AUTH_URL` to its full HTTPS address and `APP_ENV=production`. Session cookies use the Secure flag when `AUTH_URL` uses HTTPS. Local HTTP works without it. Google client settings and callbacks are no longer used. No deployment is part of this change.

In a shell that supports `source`, load the environment and start the app:

```sh
set -a
source .env
set +a
docker compose up -d postgres
npm run db:migrate
npm run db:seed
npm run dev
```

Open `http://localhost:3000/sign-in`. Only the configured owner email and password can sign in, with an active seeded membership. The seed is safe to repeat: it does not restore deleted accounts or memberships. Startup does not run the seed.

The signed session cookie lasts seven days, is HttpOnly and SameSite=Lax, and sign-out clears it from the browser. Each app process allows ten sign-in attempts per minute. The one demo owner uses this limit. The app uses no distributed login service.

`GET /api/v1/account` reloads the account, organisation and membership on every request. It returns 401 when signed out and 403 when membership is removed or belongs to another organisation. Browser headers cannot supply an identity or organisation. Recruiter endpoints use `requirePrincipal` from the core service. Role endpoints also check role assignment.

`GET /health` returns 200 only when Postgres answers. To build and run locally, keep the same environment and run `npm run build`, then `npm run start:prod`.

## Checks

```sh
npm test
```

This builds the app, checks TypeScript, starts a disposable Postgres 18 container and runs the endpoint and Playwright checks. It installs the browser binaries and, in CI, their system dependencies. Each worker gets a new database and app process, then removes them. Start Docker before these checks. Set `WORKERS` to a positive integer to limit browser workers on a small machine. The default follows the available CPU count.

To use a **disposable** Postgres cluster, set `TEST_DATABASE_URL` to its admin database. The checks create and drop only their randomly named databases. They never run against `DATABASE_URL`. For focused checks, first generate the client with `npx prisma generate`, then run `npm run test:core` or `npm run test:browser` with `TEST_DATABASE_URL` set. `npm test` is the full CI entry.

Pull requests check desktop Chromium. Scheduled checks include Microsoft Edge. Local checks use Chromium. To check an installed Microsoft Edge, run `npm run test:browser -- --project=edge` with `TEST_DATABASE_URL` set.

The shared browser fixture signs in through the real owner login, with a hash and credentials for each disposable environment. There is no identity-provider mock or test identity switch in the app. Endpoint checks cover wrong credentials, forged and expired cookies, removed membership, organisation access, password privacy and removal of Google routes. Browser checks cover both themes, keyboard errors, redirects, reload and sign-out. Owner review of rendered screens remains part of the prototype sign-off.

For migration drift checks, create a separate empty shadow database and set `SHADOW_DATABASE_URL` to it. Never point it at the app database. Compare the migration history to `prisma/schema` with Prisma's migrate diff command. Raw named checks and the shared update trigger are kept in the initial migration because Prisma does not express them.

Database timestamps use UTC. This part has no date fields on screen. Local Postgres data remains in the Docker volume when you stop the service with `docker compose down`.

## Background jobs

Set `JOB_WORKER_SECRET` to at least 32 random characters in both the web and worker
environments. It must differ from the owner session secret. Set `JOB_WEB_URL` in
the worker to the web address (HTTPS, or HTTP on localhost for local work).
After applying migrations, start the worker on the same VM:

```sh
uv sync --frozen --directory apps/agent
uv run --frozen --directory apps/agent python -m jobs.runner
```

The worker image in `apps/agent/Dockerfile` needs only Python 3.11 and the two job
settings. It has no database credentials. It polls every 60 seconds, handles one
job at a time, and finishes the current request when stopped. Request waits are
limited to 20 seconds. `--once` polls and handles at most one job for checks.
The longer interval limits requests to the web host. Due work waits until the
next poll.

The web service owns the queue. Server modules call `enqueue` from
`apps/web/src/server/jobs/service.ts` with a type, a stable idempotency key and an
object payload. A repeated key returns the first job unchanged, including after
completion. Use opaque identifiers in keys; never put personal text or secrets
there. Payloads are private database data and must be erased by their owning
privacy workflow when that work is added.

The first handler is a no-op heartbeat. Each poll inserts the current minute's
heartbeat once, using the database clock and a unique period key. Missed heartbeat
periods are skipped. This part adds no retention or scoring work. Later parts add
one file per job type under `apps/agent/jobs/handlers/` and a fixed-purpose web
endpoint. Handlers never write the database directly. Each endpoint must validate
the claim and make its effect and completion atomic through the owning service;
external effects must also use an idempotency key.

Claims use `FOR UPDATE SKIP LOCKED` and expire after 60 seconds. Failed requests
become due after 2, 4, 8 and 16 seconds, then stop after five attempts. The worker
picks up due retries on its next poll. A stopped worker's
expired claim can be claimed again; an old token cannot complete or fail it.
Longer handlers must be split into bounded work before they are added. Job rows
keep attempt counts and fixed error codes, with no provider error text in logs.
The secret permits only job endpoints and is never sent by a browser.

The full `npm test` entry also installs locked Python test packages, runs pytest,
and checks a real Python runner against the running web API and disposable
Postgres. Wider checks run in pull request CI.
