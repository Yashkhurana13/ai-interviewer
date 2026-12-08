# Screenly

T1 provides Google sign-in for a seeded owner. It includes the sign-in page in light and dark themes, a protected account endpoint and a database health check. Role management and candidate interviews follow in later parts.

Use Node 22.12 or newer and Docker. From the repository root:

```sh
npm ci
cp .env.example .env
```

Edit `.env`. Set the organisation name, its UUID and the owner's Google email. Use a long random `AUTH_SECRET`, for example the output of `openssl rand -base64 48`. Keep this file private. The example values are for local use only.

Create a Google OAuth web client in Google Cloud. Set its authorised redirect URI to `http://localhost:3000/api/auth/callback/google`. Put the client ID and secret in `.env`. The callback in another environment must use that environment's HTTPS address and the same path. Set `APP_ENV=production` there. No deployment is part of this change.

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

Open `http://localhost:3000/sign-in`. Only the seeded email can sign in. The seed is safe to repeat: it does not restore deleted accounts or memberships. Startup does not run the seed. The app saves Google's verified, stable subject on first sign-in and does not store Google access or refresh tokens. Sessions expire after eight hours. Sign-out clears the browser session.

`GET /api/v1/account` reloads the account, organisation and membership on every request. It returns 401 when signed out and 403 when membership is removed or belongs to another organisation. Browser headers cannot supply an identity or organisation. Future recruiter endpoints must use `requirePrincipal` from the core service; role assignment checks belong to the role service in the next part.

`GET /health` returns 200 only when Postgres answers. To build and run locally, keep the same environment and run `npm run build`, then `npm run start:prod`.

## Checks

```sh
npm test
```

This builds the app, checks TypeScript, starts a disposable Postgres 18 container and runs the endpoint and Playwright checks. It installs the browser binaries and, in CI, their system dependencies. Each worker gets a new database and app process, then removes them. Docker must be running. Set `WORKERS` to a positive integer to limit browser workers on a small machine. The default follows the available CPU count.

To use an existing **disposable** Postgres cluster, set `TEST_DATABASE_URL` to its admin database. The checks create and drop only their randomly named databases. They never run against `DATABASE_URL`. For focused checks, first generate the client with `npx prisma generate`, then run `npm run test:core` or `npm run test:browser` with `TEST_DATABASE_URL` set. `npm test` is the full CI entry. Pull requests check desktop Chromium; scheduled checks include Microsoft Edge. Local checks use Chromium. To check an installed Microsoft Edge, run `npm run test:browser -- --project=edge` with `TEST_DATABASE_URL` set.

Google is mocked only at its HTTP boundary in a separate test process. Auth.js still validates state, PKCE, nonce and the signed identity token. Production does not import the mock, and the mock refuses production mode. No test identity switch exists in the app. A real Google callback and owner review of rendered screens still need the owner's credentials and review.

For migration drift checks, create a separate empty shadow database and set `SHADOW_DATABASE_URL` to it. Never point it at the app database. Compare the migration history to `prisma/schema` with Prisma's migrate diff command. Raw named checks and the shared update trigger are kept in the initial migration because Prisma does not express them.

Database timestamps use UTC. This part has no date fields on screen. Local Postgres data remains in the Docker volume when you stop the service with `docker compose down`.
