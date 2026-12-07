# TeamHub

Self-hosted team chat and work management for contact-center teams working across offices, work-from-home and
campaigns. The name is configurable with `NEXT_PUBLIC_APP_NAME`.

The design (architecture, data model, socket events, permission matrix and delivery phases) is in
[docs/TEAMHUB_PLAN.md](docs/TEAMHUB_PLAN.md).

## Status

**Phase 1 of 8 is done:** company-email sign-in, invite-only accounts, workspaces, roles, member administration, audit
log and the app layout. Chat arrives in Phase 2.

| Works now                                                               | Comes later                                           |
| ----------------------------------------------------------------------- | ----------------------------------------------------- |
| Sign in with a company email + password (Google sign-in optional)       | Channels, DMs, realtime messaging (Phase 2)           |
| Invite-only sign-up from emailed links, 7-day expiry, revoke            | Rich text, mentions, files, search (Phase 3)          |
| Password reset and change (signs out other devices)                     | Notifications, PWA, Urdu/RTL (Phase 4)                |
| Workspaces and the workspace switcher                                   | To-dos, notes, reminders, polls (Phase 5)             |
| Roles (Owner → Guest) with a default permission matrix                  | Calls and screen share (Phase 6)                      |
| Members admin: change role, job titles, deactivate, sign out everywhere | Admin console, retention, hardening (Phase 7)         |
| People directory panel, light/dark/system theme, mobile layout          | Workflows, integrations, operations modules (Phase 8) |
| Append-only, hash-chained audit log                                     |                                                       |

## Sign-in rules

- Only addresses on `ALLOWED_EMAIL_DOMAINS` (exact match, comma-separated) can sign up or sign in. Changing the list
  takes effect on the next sign-in.
- Accounts are created only from invite links. The public sign-up endpoint rejects everyone else.
- People can only invite to roles below their own; nobody can be invited as Owner except by `bootstrap:owner`.
- Deactivating a member removes their access to that workspace on their next request.
- No two-factor authentication (by decision for this deployment).

## Run with Docker Compose

```bash
cp .env.example .env
```

Edit `.env`: set `ALLOWED_EMAIL_DOMAINS`, `BETTER_AUTH_SECRET` (`openssl rand -base64 32`), `POSTGRES_PASSWORD` and
`APP_URL`. Then:

```bash
docker compose up -d --build
```

```bash
docker compose run --rm tools bootstrap-owner --name "Your Company" --slug yourcompany --email you@yourcompany.com
```

Open the printed link to create the owner account. Invite and reset emails go to Mailpit at http://localhost:8025 until
`SMTP_URL` points at your real mail relay.

## Develop locally

Requires Node 22, pnpm 10 and PostgreSQL 16.

```bash
pnpm install
```

```bash
cp .env.example apps/web/.env.local
```

Set `DATABASE_URL`, `BETTER_AUTH_SECRET` and `ALLOWED_EMAIL_DOMAINS` in `apps/web/.env.local` (for the seed, use a test
domain such as `acme.test`), and put the same `DATABASE_URL` in `packages/db/.env`. Then:

```bash
pnpm db:migrate
```

```bash
pnpm db:seed
```

```bash
pnpm dev
```

The seed creates workspace `demo` with 37 fake people. Sign in as `owner1@acme.test` (or `admin1`, `hod1`, `manager1`,
`teamlead1`, `agent1`, `guest1`) with password `Demo-Password-123`. Without `SMTP_URL`, emails are printed to the dev
server log.

## Checks

```bash
pnpm lint && pnpm typecheck && pnpm test
```

```bash
pnpm e2e
```

Unit and integration tests use the `teamhub_test` database and e2e tests use `teamhub_e2e` (both reset on each run;
override with `TEST_DATABASE_URL` / `E2E_DATABASE_URL`).

## Layout

```
apps/web        Next.js app (App Router): auth, pages, server actions
packages/core   Domain services and authorization, shared by every app
packages/db     Prisma schema, migrations and client
infra/          Dockerfile
docs/           Design plan
```
