# TeamHub: Architecture & Design Plan (for approval)

Status: **approved** with two changes: no two-factor authentication, and sign-in restricted to company email domains (`ALLOWED_EMAIL_DOMAINS`). Phase 1 is built.

---

## 1. Architecture

```
                         ┌──────────────────────────────── Browser / PWA ───────────────────────────────┐
                         │ Next.js client (React, TanStack Query, Zustand, TipTap, socket.io-client,    │
                         │ LiveKit client, Service Worker: push + offline outbox in IndexedDB)          │
                         └───────┬───────────────────────┬──────────────────────────┬───────────────────┘
                          HTTPS  │ (RSC, route handlers) │ WSS (Socket.IO)          │ WebRTC
                                 ▼                       ▼                          ▼
 ┌────────────── Caddy / Nginx (TLS, HTTP/2, WS upgrade, IP allowlist hook) ──────────────┐   ┌──────────┐
 │                                                                                        │   │ LiveKit  │
 ▼                                         ▼                                                │   │ SFU +    │
┌──────────────────────────┐      ┌──────────────────────────┐      ┌──────────────────────┐ │   │ TURN     │
│ apps/web  (Next.js)      │      │ apps/realtime (Node)     │      │ apps/worker (BullMQ) │ │   └──────────┘
│ - Auth (Better Auth,     │
│   company domains only)  │      │ - Socket.IO + Redis      │      │ - reminders          │ │        ▲
│ - Server actions / REST  │      │   adapter                │      │ - scheduled messages │ │        │ token
│ - Upload signing         │      │ - handshake: session     │      │ - push / email digest│ │        │ (web)
│ - LiveKit token issuer   │      │   cookie → user          │      │ - retention purge    │ │
│ - Admin console          │      │ - room authz on join     │      │ - virus scan (ClamAV)│ │
│ - Webhooks / bot API     │      │ - message:send fast path │      │ - outgoing webhooks  │ │
└────────────┬─────────────┘      └────────────┬─────────────┘      │ - search indexing    │ │
             │       packages/core (domain services: authz + validation + persistence      │ - backups            │ │
             │       + event publish) is shared by web, realtime and worker                └──────────┬───────────┘ │
             ▼                                 ▼                                                      ▼             │
     ┌───────────────┐                ┌────────────────┐                ┌────────────────┐   ┌─────────────────┐
     │ PostgreSQL    │                │ Redis          │                │ MinIO (S3)     │   │ ClamAV (clamd)  │
     │ Prisma, FTS,  │                │ presence,      │                │ signed URLs    │   └─────────────────┘
     │ audit log     │                │ typing, rate   │                │ only           │
     │ (append-only) │                │ limits, pub/sub│                └────────────────┘
     └───────────────┘                │ BullMQ queues  │
                                      └────────────────┘
```

**Write path for a message (target < 300 ms):**
1. Client creates `clientMsgId` (UUIDv7), renders optimistically, stores in IndexedDB outbox.
2. Emits `message:send` over the socket (falls back to `POST /api/messages` if the socket is down).
3. `core.messages.send()` checks membership + permission, sanitizes rich text, runs the sensitive-data detector, inserts with a unique `(conversationId, senderId, clientMsgId)` constraint (idempotent: retries return the existing row).
4. Ack to the sender with the server id + `seq`; `message:new` broadcast to room `conv:{id}` via the Redis adapter.
5. Worker jobs (async): push notifications, mention fan-out, search index, link previews, webhooks.

**Ordering & reconnect:** each conversation has a monotonically increasing `seq`. On reconnect, the client sends `sync { conversationId, lastSeq }` and gets the gap. No duplicates thanks to `clientMsgId`.

**Authorization:** one `can(actor, action, resource)` function in `packages/core/authz`, called by every server action, route handler, socket event and job. Socket rooms are joined only server-side after a membership check, and membership changes force-leave rooms immediately.

**Search:** `SearchProvider` interface; `PostgresSearchProvider` (tsvector + GIN, `simple` config so Urdu works) first; `MeiliSearchProvider` can replace it later. Results are always filtered by conversations the user is a member of.

---

## 2. Folder structure (pnpm + Turborepo monorepo)

```
teamhub/
├─ apps/
│  ├─ web/                      Next.js App Router
│  │  ├─ app/
│  │  │  ├─ (auth)/login, invite/[token], forgot-password, reset-password
│  │  │  ├─ (app)/w/[workspaceSlug]/
│  │  │  │  ├─ c/[conversationId]/          chat view (+ ?thread=, ?msg= deep links)
│  │  │  │  ├─ ops/attendance, leads, targets
│  │  │  │  └─ layout.tsx                    rail + sidebar + right rail shell
│  │  │  ├─ (admin)/w/[workspaceSlug]/admin/ users, roles, teams, permissions,
│  │  │  │                                   headcount, analytics, audit, retention, security
│  │  │  ├─ settings/  troubleshoot/  offline/
│  │  │  └─ api/  auth/[...], messages, uploads/sign, livekit/token,
│  │  │           hooks/incoming/[token], bot/v1/*, slash/*
│  │  ├─ components/  (chat/, sidebar/, panels/, composer/, ui/ = shadcn)
│  │  ├─ features/    (query hooks + zustand stores per feature)
│  │  ├─ lib/  i18n/ (en, ur), socket client, outbox, push
│  │  └─ public/  manifest, icons (original TeamHub artwork), sw.js
│  ├─ realtime/     Socket.IO server: handlers/, middleware/auth.ts, rooms.ts
│  └─ worker/       BullMQ processors: reminders, scheduled, notify, digest,
│                   retention, scan, webhooks, index, backup
├─ packages/
│  ├─ db/           prisma/schema.prisma, migrations, seed.ts (faker only), field encryption
│  ├─ core/         domain services + authz (shared by all apps)
│  ├─ shared/       zod schemas, socket event types, permission constants, config
│  ├─ search/       SearchProvider interface + Postgres/Meili implementations
│  ├─ storage/      S3 client, signed URLs, type/size policy
│  ├─ dlp/          card number (Luhn) / CNIC / SSN detectors, masking
│  └─ config/       eslint, tsconfig, tailwind preset
├─ e2e/             Playwright specs
├─ load/            k6 scripts (500 concurrent sockets)
├─ infra/           docker-compose.yml, Caddyfile, livekit.yaml, backup/restore scripts
└─ docs/            this plan, ADRs, runbooks (restore drill, deploy)
```

---

## 3. Database schema (Prisma, abbreviated; all ids are UUIDv7, all tables have createdAt/updatedAt)

**Identity & org**
- `User` id, email (unique, company domain), name, image, locale, timezone, isActive (passwords live in `Account`, managed by Better Auth)
- `Session` id, userId, deviceLabel, ip, userAgent, lastSeenAt, revokedAt
- `Workspace` id, slug, name, logoKey, settings (json: branding, retention, ipAllowlist, assistantEnabled)
- `WorkspaceMember` workspaceId, userId, role (enum OWNER|ADMIN|HOD|MANAGER|TEAM_LEAD|AGENT|GUEST), jobTags[], extension, location (OFFICE|WFH), joinedOn, status, deactivatedAt
- `Team` id, workspaceId, kind (DEPARTMENT|LOCATION|CAMPAIGN), name; `TeamMember` teamId, userId, isLead
- `Invite` id, workspaceId, email, role, tokenHash, expiresAt, acceptedAt, invitedById
- `PermissionGrant` workspaceId, role, permission (enum), allowed (overrides the defaults below)

**Conversations & messages**
- `Conversation` id, workspaceId, kind (DM|GROUP|CHANNEL|SELF), visibility (PUBLIC|PRIVATE), isAnnouncement, category (PROJECT|DEPARTMENT|INTEREST|OTHER), name, purpose, avatarKey, archivedAt, lastSeq, restrictDownload, restrictForward, dmKey (unique, sorted user ids, for DMs)
- `ConversationMember` conversationId, userId, role (ADMIN|MEMBER), notifyLevel (ALL|MENTIONS|NONE), mutedUntil, pinnedAt, lastReadSeq, lastDeliveredSeq, markedUnreadSeq, draft (json)
- `Message` id, conversationId, seq, senderId (nullable for bots), botId, clientMsgId, body (TipTap JSON), bodyText (for FTS), searchVector (tsvector), parentId (thread root), quotedId, forwardedFromId, kind (TEXT|SYSTEM|POLL|LEAD_CARD|WORKFLOW_CARD|CALL), editedAt, deletedAt, requiresAck, scheduledFor
  - unique (conversationId, seq), unique (conversationId, senderId, clientMsgId)
- `MessageReceipt` messageId, userId, deliveredAt, readAt (written for groups ≤ 50 people / ack messages; larger rooms use the member's lastReadSeq)
- `MessageAck` messageId, userId, ackedAt
- `Reaction` messageId, userId, emoji (unique triple)
- `Mention` messageId, userId | special (CHANNEL|ALL)
- `Pin`, `Favorite`, `ThreadSubscription`
- `Attachment` id, messageId, uploaderId, key, name, mime, size, width, height, scanStatus (PENDING|CLEAN|INFECTED), thumbKey
- `Poll` messageId, multi, anonymous, closesAt; `PollOption`; `PollVote`
- `ScheduledMessage` (or Message with scheduledFor + job id)

**Productivity**
- `Todo` id, workspaceId, conversationId?, sourceMessageId?, title, description, assigneeId, dueAt, priority, status (TODO|IN_PROGRESS|DONE), position
- `Note` id, conversationId, title, content (Yjs state), `NoteVersion` noteId, snapshot, authorId
- `Reminder` id, userId, conversationId?, messageId?, text, rrule?, nextRunAt, jobId

**Workflows & integrations**
- `WorkflowTemplate` (form fields json, approval steps json), `WorkflowRequest` (snapshot of fields and steps, answers, status, current step), `WorkflowAction` (submitted / approved / rejected / commented / cancelled, with step and comment)
- `Bot` (its own `User` with `isBot`, never a workspace member; tokenHash, outgoingUrl, signingSecret, events), `IncomingWebhook` (tokenHash, conversationId), `SlashCommand`, `WebhookDelivery` (recent outgoing requests and their outcome)

**Notifications & presence**
- `PushSubscription` userId, endpoint, keys; `NotificationPref` userId, sound, desktop, emailDigest, dndSchedule json, coworkerOnlineWatch[]
- `UserStatus` userId, emoji, text, expiresAt (live presence is in Redis only)

**Admin & security**
- `AuditLog` id, workspaceId, actorId, action, targetType, targetId, ip, meta json, prevHash, hash (hash chain; app DB role has INSERT/SELECT only, enforced by trigger)
- `SensitiveAccessLog` (views/exports of masked fields)
- `RetentionPolicy` workspaceId, scope (WORKSPACE|CONVERSATION), days

**Operations**
- `Shift` (start/end minutes in the workspace time zone, grace, break allowance), `RosterEntry` (person, day, shift), `Attendance` (day, copied shift times, checkIn, checkOut, lateMinutes, note), `AttendanceBreak`
- `Lead` id, workspaceId, number (L-1001…), conversationId (channel for stage cards), campaignId, stage (NEW|VERIFICATION|VALIDATION|CLOSER|CONVERTED|REJECTED), assigneeId, customerName, phoneEnc, phoneHash (keyed hash for duplicates and do-not-call matches), phoneLast4, dobEnc, addressEnc, duplicateOfId, numberCheck status/source/detail/checkedAt, convertedById; `LeadEvent` (history, never personal data); `DncEntry` (internal do-not-call list: hash, last 4 digits, reason)
- `Target` teamId, metric (LEADS_CREATED|LEADS_CONVERTED), period (DAY|WEEK|MONTH), value, perPerson

Sensitive fields are encrypted with AES-256-GCM (app-level envelope keys from the environment / KMS), and blind-indexed with HMAC for duplicate lookup.

---

## 4. Socket event list

All payloads are Zod-validated; every handler calls `can()`; rate limits are per user per event (Redis token bucket).

| Direction | Event | Payload / notes |
|---|---|---|
| C→S | `sync` | `{ conversations: [{id,lastSeq}] }` → missed messages + updated counts |
| C→S | `conversation:open` / `:close` | joins/leaves the *focus* room (for typing, read) |
| C→S | `message:send` | `{conversationId, clientMsgId, body, parentId?, quotedId?, attachmentIds?, ack?}` → ack `{id, seq}` or error |
| C→S | `message:edit` / `message:delete` | `{id, body?}` |
| C→S | `message:react` | `{id, emoji, on:boolean}` |
| C→S | `message:read` | `{conversationId, seq}` (debounced) |
| C→S | `message:delivered` | `{conversationId, seq}` |
| C→S | `message:ack` | `{id}` (acknowledge required) |
| C→S | `typing:start` / `typing:stop` | `{conversationId, threadId?}` (TTL 5 s in Redis) |
| C→S | `presence:set` | `{state: online|away|busy, status?}` |
| C→S | `poll:vote` | `{messageId, optionIds}` |
| S→C | `message:new` / `:updated` / `:deleted` | full DTO / patch |
| S→C | `reaction:updated` | `{messageId, emoji, userIds}` |
| S→C | `receipt:updated` | `{conversationId, userId, readSeq, deliveredSeq}` |
| S→C | `typing` | `{conversationId, userIds}` |
| S→C | `presence:changed` | `{userId, state, status}` (only to users who share a workspace) |
| S→C | `conversation:created` / `:updated` / `:member_added` / `:member_removed` / `:archived` | |
| S→C | `unread:updated` | `{conversationId, unread, mentions}` |
| S→C | `notification` | mention / reminder / workflow task / ack request |
| S→C | `call:ring` / `call:ended` | `{callId, conversationId, from, kind}` |
| S→C | `todo:*`, `note:*`, `lead:*`, `workflow:*` | entity change events for open panels |
| S→C | `session:revoked` | forces logout |

Rooms: `user:{id}` (all of a user's devices), `conv:{id}` (members only), `ws:{id}:presence`.

---

## 5. Permission matrix (defaults; Owner/Admin can override per workspace)

| Permission | Owner | Admin | HOD | Manager | Team Lead | Agent | Guest |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Send in channels they belong to | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Start DMs / group chats | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | only with members of shared channels |
| Create public channel | ✔ | ✔ | ✔ | ✔ | ✔ | ✖ | ✖ |
| Create private channel | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✖ |
| Post in announcement channel | ✔ | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ |
| Use @channel | ✔ | ✔ | ✔ | ✔ | ✔ | ✖ | ✖ |
| Use @all | ✔ | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ |
| Delete others' messages | ✔ | ✔ | own dept | ✖ | ✖ | ✖ | ✖ |
| Invite members | ✔ | ✔ | ✔ | ✔ | ✖ | ✖ | ✖ |
| Invite guests | ✔ | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ |
| Deactivate users / reset sessions | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ | ✖ |
| Edit roles & permission matrix | ✔ | ✖ (no Owner changes) | ✖ | ✖ | ✖ | ✖ | ✖ |
| Export messages / data | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ | ✖ |
| View headcount directory | ✔ | ✔ | own dept | own teams | own team | ✖ | ✖ |
| Export headcount | ✔ | ✔ | own dept | ✖ | ✖ | ✖ | ✖ |
| View unmasked lead PII | ✔ | ✔ | ✔ | ✔ | ✖ (masked) | assigned leads only | ✖ |
| Manage leads / move stage | ✔ | ✔ | ✔ | ✔ | ✔ | assigned leads | ✖ |
| Manage shifts / attendance | ✔ | ✔ | ✔ | ✔ | own team | self check-in | ✖ |
| Set team targets | ✔ | ✔ | own dept | own teams | own team | ✖ | ✖ |
| View analytics | ✔ | ✔ | own dept | own teams | ✖ | ✖ | ✖ |
| View audit log / set retention | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ | ✖ |
| Manage integrations / bots | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ | ✖ |

Channel-level admins can additionally rename, set the purpose, add or remove members, pin, and archive their channel. Every view and export of unmasked PII is written to the audit log (`lead.pii_viewed`, `lead.exported`).

---

## 6. Decisions to confirm

1. **Auth library:** Better Auth (sessions/devices, Google, invite-only gating). No 2FA. Only addresses on `ALLOWED_EMAIL_DOMAINS` can sign up or sign in, enforced in the user-creation and session-creation hooks.
2. **Collaborative notes:** Yjs over the existing Socket.IO service (no extra server), with snapshots stored as versions.
3. **GIF search:** needs a Giphy or Tenor API key. If none is set, the GIF button is hidden (never shown as a dead button).
4. **Google SSO / Drive picker:** needs a Google Cloud OAuth client; disabled until configured.
5. **Assistant:** off by default; uses the Claude API through a server-side key when enabled by an admin. Data only from conversations the user can read.
6. **Virus scanning:** ClamAV container; files stay "scanning" (not downloadable) until marked clean.
7. **Push:** Web Push with self-generated VAPID keys (no third-party push service).
8. **Number check:** the `NumberCheckProvider` interface ships with a manual/CSV-blacklist provider; a real DNC provider is plugged in once you choose one and supply credentials.

## 7. Phase delivery

Phases 1–8 exactly as in the brief. Each phase ends with `pnpm lint && pnpm typecheck && pnpm test && pnpm e2e`, a summary, and "how to try it" steps (`docker compose up`, seeded login). This is several sessions of work. Phase 1 alone is the monorepo, Docker Compose stack, company-email auth and invites, workspace and roles, and the full app shell.
