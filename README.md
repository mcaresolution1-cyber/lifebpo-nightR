# TeamHub

Self-hosted team chat and work management for contact-center teams working across offices, work-from-home and
campaigns. The name is configurable with `NEXT_PUBLIC_APP_NAME`.

The design (architecture, data model, socket events, permission matrix and delivery phases) is in
[docs/TEAMHUB_PLAN.md](docs/TEAMHUB_PLAN.md).

## Status

**Phases 1 and 2 of 8 are done:** company-email sign-in, invite-only accounts, workspaces, roles, member
administration, audit log, and realtime chat (channels, direct and group messages, presence, unread counts and read
receipts).

| Works now                                                                                    | Comes later                                           |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Sign in with a company email + password (Google sign-in optional)                            | Rich text, mentions, threads, files, search (Phase 3) |
| Invite-only sign-up from emailed links, 7-day expiry, revoke                                 | Notifications, PWA, Urdu/RTL (Phase 4)                |
| Password reset and change (signs out other devices)                                          | To-dos, notes, reminders, polls (Phase 5)             |
| Workspaces, workspace switcher with unread badges                                            | Calls and screen share (Phase 6)                      |
| Roles (Owner → Guest) with a default permission matrix                                       | Admin console, retention, hardening (Phase 7)         |
| Members admin: change role, job titles, deactivate, sign out everywhere (live)               | Workflows, integrations, operations modules (Phase 8) |
| Public, private and announcement channels; browse and join; channel admins; archive          |                                                       |
| Direct messages, group chats (up to 20), notes to yourself; pin and close chats              |                                                       |
| Live messages, edit and delete, typing indicator, sent / delivered / read ticks, "Seen by"   |                                                       |
| Unread counts and divider, mark as unread, online / away / busy presence (auto-away)         |                                                       |
| Messages queue while offline and send on reconnect (no duplicates)                           |                                                       |
| People directory with presence and "Message" buttons, light/dark/system theme, mobile layout |                                                       |
| Append-only, hash-chained audit log                                                          |                                                       |

Known limits in this phase: long message histories are paged (50 at a time) but not yet virtualized; socket rate
limits are per connection, in memory; moderation is workspace-wide (department-scoped moderation is Phase 7).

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

Open http://localhost:3000 (or your `SITE_ADDRESS`). Caddy serves the app and forwards `/socket.io` to the realtime
service, so browsers use one origin. Open the printed link to create the owner account. Invite and reset emails go to Mailpit at http://localhost:8025 until
`SMTP_URL` points at your real mail relay.

## Develop locally

Requires Node 22, pnpm 10, PostgreSQL 16 and Redis 7.

```bash
pnpm install
```

```bash
cp .env.example apps/web/.env.local
```

Set `DATABASE_URL`, `BETTER_AUTH_SECRET`, `ALLOWED_EMAIL_DOMAINS` (for the seed, use a test domain such as
`acme.test`), `REDIS_URL` and `REALTIME_PUBLIC_URL=http://localhost:3001` in `apps/web/.env.local`, and put the same
`DATABASE_URL` in `packages/db/.env`. The realtime service reads the same `.env.local`. Then:

```bash
pnpm db:migrate
```

```bash
pnpm db:seed
```

```bash
pnpm dev
```

`pnpm dev` starts the web app on :3000 and the realtime service on :3001. The seed creates workspace `demo` with 37
fake people and channels `#general`, `#announcements` and `#medicare-night-shift`. Sign in as `owner1@acme.test` (or `admin1`, `hod1`, `manager1`,
`teamlead1`, `agent1`, `guest1`) with password `Demo-Password-123`. Without `SMTP_URL`, emails are printed to the dev
server log. To see realtime chat, sign in as two people in two browser profiles (or a normal and a private window).

## Checks

```bash
pnpm lint && pnpm typecheck && pnpm test
```

```bash
pnpm e2e
```

Unit and integration tests use the `teamhub_test` and `teamhub_rt_test` databases and Redis database 15; e2e tests use
`teamhub_e2e` and Redis database 14, and start both the app and the realtime service. Databases are reset on each run
(override with `TEST_DATABASE_URL`, `REALTIME_TEST_DATABASE_URL`, `E2E_DATABASE_URL`, `TEST_REDIS_URL`,
`E2E_REDIS_URL`).

## Layout

```
apps/web               Next.js app (App Router): auth, pages, chat UI, JSON API under /api/w/[slug]
apps/realtime          Socket.IO service: auth from the session cookie, rooms, presence, typing, receipts
packages/core          Domain services and authorization, shared by every app
packages/db            Prisma schema, migrations and client
packages/realtime-bus  Publishes events to sockets from the web app (via Redis) or the socket service
infra/                 Dockerfile, Caddyfile
docs/           Design plan
```
