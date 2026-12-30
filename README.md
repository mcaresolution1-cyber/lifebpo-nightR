# Nightrr by Life BPO

Self-hosted team chat and work management for contact-center teams working across offices, work-from-home and
campaigns. The logo (a headset with a live voice level) is `apps/web/public/icon.svg`; the app icons in
`apps/web/public/icons/` are drawn from it. Opening the app shows a short animated start screen, and pages that are
loading show the same mark in motion (inside a partner agency's portal, a plain loader with no company branding).

The design (architecture, data model, socket events, permission matrix and delivery phases) is in
[docs/TEAMHUB_PLAN.md](docs/TEAMHUB_PLAN.md).

## Status

**Phases 1–7 of 8 are done:** company-email sign-in, invite-only accounts, workspaces, roles, member
administration, audit log, realtime chat (channels, direct and group messages, presence, unread counts and read
receipts), rich messaging (formatting, mentions, reactions, threads, files, search, pins and favorites), and
notifications and preferences (custom status, Do Not Disturb, sounds, desktop and push alerts, per-chat mute, email
digests, Urdu with right-to-left layout, keyboard shortcuts, connection check, installable app), and team tools
(polls, to-dos with list and board views, collaborative notes with version history, reminders), voice and video
calls with screen sharing, and the admin console with security controls and backups.

| Works now                                                                                             | Comes later                               |
| ----------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Sign in with a company email + password (Google sign-in optional)                                     | GIF search (needs a GIF provider API key) |
| Invite-only sign-up from emailed links, 7-day expiry, revoke                                          | Call recording                            |
| Tech Administration panel: workspaces, Super Admins, one mail server; violation emails; HR email      |                                           |
| Password reset and change (signs out other devices)                                                   | Live cursors in notes                     |
| Workspaces, workspace switcher with unread badges                                                     |                                           |
| Roles (Owner → Guest) with a default permission matrix                                                |                                           |
| Members admin: change role, job titles, deactivate, sign out everywhere (live)                        | Assistant (Phase 8)                       |
| Public, private and announcement channels; browse and join; channel admins; archive                   |                                           |
| Direct messages, group chats (up to 20), notes to yourself; pin and close chats                       |                                           |
| Admin console: create channels and private groups, choose members and group admins                    |                                           |
| Live messages, edit and delete, typing indicator, sent / delivered / read ticks, "Seen by"            |                                           |
| Unread counts and divider, mark as unread, online / away / busy presence (auto-away)                  |                                           |
| Messages queue while offline and send on reconnect (no duplicates)                                    |                                           |
| People directory with presence and "Message" buttons, light/dark/system theme, mobile layout          |                                           |
| Append-only, hash-chained audit log                                                                   |                                           |
| Rich text: bold, italic, underline, strike, colors, links, lists, quotes, code with highlighting      |                                           |
| @mentions with suggestions; @channel / @all limited by role; mentions highlighted and counted         |                                           |
| Emoji reactions (who reacted), emoji picker with search and recents                                   |                                           |
| Threads with live reply counts and thread typing; reply with quote; forward; copy link                |                                           |
| Pin messages, favorites, drafts kept per chat, jump to any message from links and results             |                                           |
| Files: paste, drop or attach; virus scan (ClamAV); image previews and lightbox; download              |                                           |
| Search panel: messages (by person, conversation, dates), files, people, channels                      |                                           |
| Files panel (shared / pinned, by type, per chat or everywhere) and Favorites panel                    |                                           |
| Custom status with emoji and auto-clear; shown in the directory, chat headers and messages            |                                           |
| In-app alerts with sounds (synthesized, no audio files); desktop notifications; Web Push              |                                           |
| Per-chat level (all / mentions only / nothing) and mute for a while or until unmuted                  |                                           |
| Do Not Disturb schedule (days and hours, your time zone) and "pause notifications" for a while        |                                           |
| "Tell me when they're online" alerts for chosen coworkers; hourly or daily email digests              |                                           |
| English and Urdu (right-to-left); time zone; keyboard shortcuts with a help overlay (Ctrl /)          |                                           |
| Connection check page with a copyable report; installable app (PWA) with an offline page              |                                           |
| Polls: single or multiple choice, anonymous option, closing time, live results, close early           |                                           |
| To-dos per chat and "My to-dos": assignee, due date, priority, status; from a message; board view     |                                           |
| To-do report download (CSV, safe to open in spreadsheets)                                             |                                           |
| Notes: shared documents per chat, edited live by several people, saved versions and restore           |                                           |
| Reminders: one-time or repeating (daily, weekdays, weekly, monthly); about a message; in a chat       |                                           |
| Voice and video calls in any chat; screen sharing; ringing with accept / decline; missed calls        |                                           |
| Calls stay connected while you move between chats; call cards show duration; join from a banner       |                                           |
| Meeting tools: raise hand (queued in order), reactions, people panel, ring more members into a call   |                                           |
| Hosts (who started the call, or an Owner/Admin) lower hands and mute one person or everyone else      |                                           |
| Minimize a call to a small movable player; grid or speaker view; pin a person; full screen; shortcuts |                                           |
| Admin console: members, bulk import from CSV, teams (department / campaign / site / squad)            |                                           |
| Permission matrix editor: per role, with scopes (own team, department, everyone); reset to default    |                                           |
| Headcount with filters and CSV export; analytics (active people, messages, to-do completion)          |                                           |
| Audit log viewer with filters, CSV export and a tamper check of the hash chain                        |                                           |
| Message retention (workspace and per channel); per-channel no-download and no-forward switches        |                                           |
| Approved networks (IP allowlist); warning before posting card, CNIC or SSN numbers                    |                                           |
| Signed-in devices in Settings, sign out one or all others; API write rate limits (shared, Redis)      |                                           |
| Nightly database and file backups with checksums; tested restore script                               |                                           |
| Attendance: check in and out, breaks, late / absent / long-break / early-leave flags, team board      |                                           |
| Shifts (overnight shifts supported) and a weekly roster; attendance CSV export                        |                                           |
| Break types (paid / unpaid, with limits) and a payroll CSV (worked, paid and unpaid breaks, active)   |                                           |
| Transparent activity monitoring with consent: screenshots of a shared screen, idle time, My Activity  |                                           |
| Leaderboards per team: sales and transfers entered by team leads, team and per-person targets         |                                           |
| Workflows: request forms with ordered approval steps; My tasks and My processes; starter forms        |                                           |
| Bots: API token, incoming webhooks, signed outgoing events, custom and built-in slash commands        |                                           |
| Google Drive picker in the composer (optional; shares links to the chosen files)                      |                                           |

Notifications: the server decides who is alerted (chat level, mute, Do Not Disturb, thread followers, mentions); open
tabs get an in-app alert over the socket, and people with no open tab get Web Push on every subscribed device. Push
needs VAPID keys in `.env` (see below); without them everything else still works. A bar at the top asks each person
once to turn notifications on (again a week after "Not now"; if the browser blocks them, it says how to allow them);
turning them on also subscribes that device to push. Reminders stay on screen until dismissed, in the app and as a
system notification. Urdu covers the app's navigation,
chat, settings and help screens; admin screens and sign-in pages are still English. Interface strings are keyed by
their English text, so anything not yet translated shows in English, and a test fails if a translated screen is
missing an Urdu entry.

Team tools: polls are messages, so they can be searched, pinned, reacted to and discussed in threads. Anonymous polls
never reveal who voted for what, not even to the poll's author. To-dos in a chat are shared with its members;
personal to-dos are visible only to their creator and assignee; assignees get an alert. Notes are Yjs documents
synced over the realtime service; edits are stored as they arrive and merged in the background, with an automatic
version every 30 minutes of editing as well as versions you save. Reminders are delivered by the worker (checked
every 20 seconds) as an alert plus a note in "message myself", or posted in the chat for everyone; repeating
reminders keep their local time across daylight-saving changes.

Activity stamps: the chat timeline shows who did what and when (hover the time for the full date): joins, adds,
removals, renames, icon and colour changes, admin changes, pins, shared to-dos added or completed, notes created, polls
closed and reminders set on a chat or message. A reminder stamp shows when it is due, never its text. Stamps are not
counted as unread and never notify. Channel admins (and anyone in a group chat) can give the chat a business icon (28 line icons such as Headset, Deals, Reports, Compliance) and a
name colour under Details; channel and group names show bold in their colour in the sidebar and header.

Calls: media goes through a self-hosted LiveKit server (Docker Compose profile `calls`); Nightrr stores who joined
and for how long, and gives each person a 10-minute token for that call's room only. Direct and group chats ring
everyone else; channels show a "Join" banner instead. A direct call nobody answers ends after a minute as a missed
call. The worker checks the media server every 15 seconds, so people who close the tab are counted as gone and empty
calls end. Calls need `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in `.env` (the setup script generates them) and,
on a server, TCP 7881 and UDP 7882 open; without the keys the call buttons are hidden.

In a call: Ctrl+D turns the microphone on or off, Ctrl+E the camera, Ctrl+Alt+H raises or lowers your hand. Raised
hands are set by Nightrr's server on the media server (so nobody can raise a hand in someone else's name) and show
on each tile with their place in the queue. Reactions travel over the call's own data channel and are never stored.

Admin and security: the admin console (`/w/<slug>/admin`) shows only the sections your role may use. Permission
changes apply on the next request; the Owner's own rights cannot be removed. Scoped permissions follow teams: a head of
department sees and moderates the people in their department teams, a team lead their own teams. Bulk import reads a
CSV (email, role, location, extension, job titles, department, campaign, site, joined on), shows every row's problems
before anything is created, and sends invites; the profile is applied when the invite is accepted. Retention deletes
messages older than the limit every night at 03:15 (Pakistan time) and records how many in the audit log. With approved
networks set, sign-ins from other addresses see a "network not allowed" page (the Owner is never locked out). Backups
run daily in the `backup` service; see [infra/deploy/README.md](infra/deploy/README.md) for restore steps.

Operations: shifts are set in the workspace's time zone (Asia/Karachi by default); a shift that ends before it
starts runs past midnight, and check-ins after midnight count for the shift that started the evening before. Check-in
opens two hours before a rostered shift; people without a shift that day can still check in. Agents see only their
own attendance; team leads see and plan their own teams. On the leaderboard, team leads (and managers above them)
enter each person's sales and transfers for a day, up to two months back; everyone in the team sees the ranking for
a day, week or month, compared with the period before, and progress toward the team's targets.

Channels and groups: by default agents message one person at a time and chat in the channels they are given; team
leads and above create private groups, start group chats and add people. Channel admins add and remove people in
their own channels. Owners and admins see every channel and private group under Admin console → Channels and groups
(names and members only, never messages), create one for a team without joining it, pick its admins, and add,
remove or archive; those changes are written to the audit log. Each of these rights can be given to or taken from
any role in Admin console → Permissions.

Workflows: admins build request forms (Admin console → Workflows) with text, number, date, choice and tick-box
fields, and up to eight approval steps decided in order: a named person, anyone with a role or higher, the
requester's team lead (optionally of their department or campaign), or whoever holds a duty (HR, IT or Finance).
Admins assign duty holders and team leads under Admin console → Workflows → Approvers. A step nobody holds yet goes
to the workspace's Owners and Admins, and if the Owner sent it and nobody else can decide, the Owner decides it, so a
request never gets stuck; it moves to the assigned people as soon as someone is assigned. Each step needs one approval;
nobody else approves their own request, and rejecting needs a reason. A request keeps the form and steps it was sent with, so editing a
workflow never changes requests already in flight. Approvers get an alert and find the request under "My tasks"; the
requester follows it under "My processes". "Add starter workflows" adds leave, IT support, expense claim and hiring
request forms to adjust.

Integrations: admins add bots under Admin console → Integrations. A bot has its own name and posts with a "Bot"
label, but it is not a workspace member: it never signs in, is not counted in headcount, and works only in the
channels an admin added it to (public ones, or private ones that admin is in; members see a note when it joins).
Other systems post through its API token (`Authorization: Bearer thb_…`, see the page for the endpoints) or an
incoming webhook URL per channel. If the bot has an outgoing URL, new messages in its channels are POSTed there
by the worker (retried 5 times) and its slash commands are answered from there within 5 seconds. Every request is
signed (`X-Nightrr-Signature`, HMAC-SHA256 of timestamp and body). Outgoing URLs must be public https addresses;
private-network addresses are refused when connecting. Built-in commands: `/help`, `/todo`, `/status`, `/mute`,
`/unmute`. Tokens are stored hashed and shown once. The Google Drive picker appears when `GOOGLE_PICKER_API_KEY`
and `GOOGLE_PICKER_APP_ID` are set (see `.env.example`); it shares links, and Drive keeps its own permissions.

AI assistant (optional, off by default): with `ANTHROPIC_API_KEY` set and the switch on under Admin console →
Integrations, members (not guests) get an Assistant button in each chat to summarize unread messages, draft a reply
(placed in the message box for them to edit and send) and list action items (which can be added as to-dos). It reads
only chats the member belongs to, and only when they ask. That chat text is sent to Anthropic's Claude API, with CNIC,
SSN and card numbers removed first; each use is audited (`assistant.used`, without the text) and limited to 10 a minute
per person. Check your company's policy before turning it on.

Known limits so far: long message histories are paged (50 at a time) but not yet virtualized; socket rate limits are
per connection, in memory. GIF search is not
included: it needs an API key from a GIF provider and will be added as an optional integration. Search uses PostgreSQL
full-text search behind a `SearchProvider` interface, so a dedicated engine can replace it later.

## Closer CRM

A separate, locked area of the app for final-expense applications, opened from **Closer CRM** in the sidebar. Everyone on
the team (not guests) sees it in the menu, but it opens only with their own private access key: without one the page
asks for a key and every CRM API answers "not found". When an admin assigns a key, the person's open CRM page switches
to key entry at once, and the key plus a new PIN open the CRM immediately.

- **Access:** a CRM admin gives each person a role (Closer, Writing Agent, Team Leader, Admin, Super Admin) and a
  one-time private access key (valid 72 hours by default). The person enters it once and chooses their own 6-digit CRM PIN.
  The PIN unlocks the CRM on each new device and after 30 minutes idle. 5 wrong attempts lock the PIN. Anyone who
  forgot or locked their PIN chooses "Forgot your PIN?", confirms with their normal Nightrr sign-in (account password,
  or a fresh Google sign-in) and sets a new one; an admin can still issue a new access code instead. Every attempt
  (right, wrong, or not a 6-digit PIN at all) is shown on screen and written to the audit log. No two-factor authentication. Admins manage Closers and Writing Agents; the Super Admin
  manages everyone.
- **Flow:** a closer fills the one-page application (8 sections, autosaved, DNC screenshot required) and submits it.
  Before submitting, the closer picks the writing agent: any of the company's writing agents or a partner agency's
  (grouped by agency). It goes straight into that writing agent's queue as "Awaiting review" and they are notified;
  leaders and admins can still reassign it. The writing agent marks the status (Verified, Call again, Scheduled call,
  Unable to contact, Not interested, Deal closed), and the closer is notified of each one. A lead can be returned to
  the closer, with a reason, only after a status is marked: never straight from "Awaiting review". Follow-ups (Call again, Scheduled call) need a date and time and remind the writer. Only admins reopen a final status. Every change is in the lead's
  append-only audit trail.
- **Who sees what:** closers see their own leads in full until they submit, then only a summary; writers see the
  leads assigned to them, plus every closed deal under Closed Deals (read-only: sensitive fields stay masked, no
  reveal, no DNC screenshot, no download; they can comment); leaders see their team; admins see everything. CSV/PDF downloads are watermarked and logged,
  and only the Super Admin can export full sensitive data.
- **Data protection:** SSN, date of birth, medical notes, routing and account numbers and the DNC screenshots are
  encrypted at rest (AES-256-GCM) with `CRM_ENCRYPTION_KEY`, shown masked, and revealed field by field (logged). Chat
  cards, notifications and logs carry only the Lead ID, closer, carrier and premium, never client data.
- **Primary and backup carrier:** section 6 of the application has a required **Primary carrier** list and an
  optional **Backup carrier** list (default "No backup carrier"). The backup is recorded only: it opens no other
  questions and cannot be the same product as the primary. Both show in the lead drawer, the lead list search, and
  the CSV ("Primary carrier", "Backup carrier") and PDF exports; chat cards show the primary only. Every workspace
  starts with the legacy CRM's ten products (Citizens/CICA Life, GTL, Transamerica, American-Amicable, Mutual of
  Omaha) in the legacy order.
- **Managing carriers (CRM admins):** CRM Settings → Carriers adds, renames, reorders, switches off and removes
  carriers and products. A carrier or product used on any application cannot be removed (switch it off instead:
  it leaves both lists and those applications keep it).
- **Carrier questions (CRM admins):** each product has its own application questions, under **Questions** next to
  it in CRM Settings → Carriers. Admins add, edit, reorder and remove questions (Yes / No, short or long answer,
  number, date, or one of a list), mark them required or optional, and can copy another product's questions. When a
  closer picks that product as the **primary** carrier, its questions open in section 6; required ones must be
  answered before submitting. The backup carrier never opens questions. Answers are health details: they are stored
  encrypted with the other secure fields, appear in the lead drawer and the PDF for people who may see sensitive
  details (not writers reading closed deals), and never go into the CSV, chat, notifications, search or logs. An
  answer keeps its question's text, so it stays readable after the question is reworded or removed. Every change to
  questions, and every removal of a carrier or product, is in the audit log.
- **Chat and leaderboard:** pick a private channel under CRM Settings to get a card for each new application and
  each closed deal. The CRM leaderboard ranks closers by deals closed, then premium (today, week, month or a range).
  Below it, writing agents, leaders and admins see every application submitted in the period: lead ID and client
  name, closer, writing agent, submit date and status, and nothing else from the application. Closers see only the
  rankings; partner agencies do not see the board.

**Set up:** `CRM_ENCRYPTION_KEY` must be in `.env` (`openssl rand -hex 32`; `setup-server.sh` adds one). **Back it up
with your database backups**: without it, encrypted client data cannot be read. To rotate, move the old key to
`CRM_ENCRYPTION_KEY_PREVIOUS` and set a new one. Then the workspace owner opens Admin console → Closer CRM →
"Become the CRM Super Admin", uses the code shown there, adds people, and sets up the carriers' application questions from inside the CRM.
The development seed creates a CRM with fake data; every seeded CRM account uses PIN `582047`.

## Partner agencies (branded CRM portal)

A partner writing agency (for example TruePromise&Legacy) works your CRM leads from a portal with **its own name
and colour**. Leads stay in your CRM: nothing is copied, and every lead, comment and outcome is the same record your
closers and leaders see.

**Set up** (Owner or Admin): Admin console → Agencies → Add agency: name, the agency's email domain(s), the address
of its sign-in page (`/a/{name}`), its colour and a tagline. Then invite its people from the same page; tick
**Agency manager** for whoever shares out the agency's leads. Once someone has joined, a CRM admin gives them the
Writing Agent role and their private key under Closer CRM → Team and Access, as for anyone else.

**Sign-in.** Agency people sign in only with an address on the agency's domain, at the agency's own sign-in page.
That browser keeps using the agency's page until someone picks "Company sign-in". There is no second factor.
Turning an agency off signs its people out and closes its sign-in page; turning one person off does the same for them.

**What they see.** The portal shows only the agency's CRM, under the agency's name and colour; the company's other
pages, its leaderboard and its people are closed to them, on the server. They are Guests tagged with the agency and
cannot be given any other role or any CRM role but Writing Agent.

- A writer sees only the leads assigned to them, plus closed deals of their own.
- The agency manager sees all the agency's leads, and an **Agency leads** page with the leads waiting to be shared out.
  They can pass a lead to any of the agency's writers (or take it), and to no one else.

**Sending leads.** In a lead, a leader or admin picks either one of the agency's writers or the agency's
**queue** (its manager is told: "New lead for {agency}"). Leads lists can be filtered by agency, and show the agency
next to the writer.

**What comes back.** When an agency writer records an outcome, returns a lead, or comments, the lead's closer and
the leaders of the closer's team are notified, with the agency's name ("TruePromise&Legacy: Call again"). Comments
from your side notify the agency writer. Notifications never carry client details.

In the demo seed: agency TruePromise&Legacy at `/a/truepromise-legacy`, `manager1@truepromise.test` (manager) and
`writer1@` / `writer2@truepromise.test`, password and PIN as for the other demo accounts.
To try the round trip, sign in as `agent1@acme.test` (a closer): four of their applications went to TruePromise&Legacy
writers. One is new in `writer1@`'s queue, two were marked (Unable to contact, Call again) and returned with the
writer's reason, and one is Deal Closed.

### Tech Administration

One platform account, outside every workspace, runs the server from **/tech**. It is not a workspace role: the Tech
Administration is never a member, so it does not appear in any people list, channel or chat. From the panel it:

- creates any number of workspaces, each with a one-time invite for its first Super Admin (emailed when a mail server is
  set up, and always shown once to copy);
- appoints and removes each workspace's Super Admins (invite a new one, or promote a member; removing one leaves them an
  Admin). Nobody inside a workspace can make someone a Super Admin;
- opens any workspace's **Admin console** with Super Admin rights (members and roles, teams, channels, permissions,
  security, agencies, email choices, audit log), in its own frame. Chats, the CRM and every other workspace page stay
  closed to it, on pages and API alike, and the workspace's IP allowlist cannot lock it out;
- deletes workspaces (typing the URL to confirm);
- sets the one mail server every workspace sends through (**/tech → Email server**).

Every action is audited (`workspace.created`, `workspace.deleted`, `member.role_changed`, `invite.created`,
`mail.settings.updated`, `tech_admin.set_up`). Set it up on the server; the command prints a one-time link (24 hours)
where you choose the password, and running it again gives a new link:

```bash
pnpm bootstrap:tech-admin --email aaqib@lifebpo.com
docker compose run --rm tools bootstrap-tech-admin --email aaqib@lifebpo.com   # with Docker Compose
bash infra/demo/add-tech-admin.sh aaqib@lifebpo.com                             # in the demo
```

The Tech Administration signs in at `/login` with its own address (it does not need to be on `ALLOWED_EMAIL_DOMAINS`)
and lands on `/tech`. There is only one; `--replace` moves it to another address and signs the old one out.

### Deleting a workspace

The Tech Administration (Tech panel → Manage → Delete workspace) or the workspace's Super Admin (**Admin console →
Workspace**) can delete a workspace by typing its URL to confirm. Everything
in it goes: channels, messages, files, CRM applications, attendance, reports and its audit log. People keep their
accounts and any other workspace. A `workspace.deleted` entry in the global audit log records who deleted it.

## Activity monitoring (transparent, opt-in per person)

Off until the Owner, an Admin or HR turns it on (Attendance → Breaks and monitoring; who may is the
`monitoring.manage` row of the permission matrix). HR sets it for the roles below Admin; whether Admins or HR are
monitored, and whether Admins may open screenshots, stay with the Owner and Admins. It is built to be seen, never hidden:

- **Consent first.** Everyone in a monitored role (chosen in the policy; all locations) is shown the terms and picks
  "I agree" or "I don't agree"; the decision is kept with time, IP and browser, and cannot be edited. Anyone who
  declines can still clock in; nothing is captured and their manager sees that they declined. Consent can be
  withdrawn at any time, and changing what is captured, how long it is kept or who may open it asks everyone again.
- **Only on shift, never on a break.** The server refuses every screenshot and activity report unless the person
  has agreed, is clocked in and is not on a break. The browser captures only a screen the person chose to share
  (the browser shows its own sharing bar), and a banner that cannot be closed sits above every page while monitoring
  applies. No keystrokes, clipboard, webcam, microphone, page contents or app names are recorded; there is no hidden
  mode.
- **People see their own data.** My Activity shows every screenshot (with a deletion countdown), hourly active and
  idle time, and who opened their screenshots, when and why.
- **Access to others' screenshots.** Leads and admins see totals only. Screenshots can be opened by the owner, and by
  admins or leads only if the policy allows it, for a stated reason; access lasts 24 hours, every opened screenshot is
  logged (append-only) and the person is notified.
- **Storage.** Screenshots are encrypted with `CRM_ENCRYPTION_KEY` (so monitoring cannot be turned on without it),
  served through one-minute links bound to the viewer, kept out of chat, search and notifications, and deleted by the
  worker after the retention period (30 days by default).

## HR role, shift check-in and the post-shift lock

**HR** is a workspace role between Admin and Head of Department, for people operations. What it may do comes from the
permission matrix (Admin console → Permissions has an HR column like every other role), and its defaults are narrow:

- `attendance.manage` (all): shifts, the weekly roster (one person or many at once), the Team board, break types and
  the attendance export; `monitoring.manage`: the Breaks and monitoring policy; `shift.lock.override`: extend or lift
  someone's post-shift lock. Chat basics as for a Manager. Nothing else: no CRM (that still needs a CRM access key),
  no member, permission, security, audit, analytics or integration settings, and HR is not counted in "Manager or
  above" workflow approval steps. Any of this can be widened or narrowed from the matrix.
- HR covers Head of Department, Manager, Team Lead and Agent. Owners' and Admins' shifts, roster days, attendance and
  monitoring are only changed by an Owner or Admin (the server refuses it, and HR's Team board leaves them out).
- Only an Owner or Admin can make someone HR (Admin console → Members and invites; audited as `member.role_changed`).
- Every HR action is in the audit log: `shift.created`/`updated`/`archived`, `roster.updated`,
  `monitoring.policy_changed`, `shift.lock_extended`, `shift.lock_released`.

**Check-in reminder.** At the start of each rostered shift, everyone below Admin (HR included) who has not checked in
gets "Your shift starts now — check in to access Nightrr." in the app (a bar with a Check in button), by Web Push when
the app is closed, and by email when a mail server is set up (Admin console → Email). Once the shift's grace time has passed (15 minutes by default,
set per shift under Attendance → Shifts) they are reminded again and the Team board shows them as **Late** and **Not
checked in**; after the shift ends without a check-in they show as **Absent**. The worker checks every minute and sends
each reminder once; checking in clears the bar and the reminders. The Team board has a "Not checked in" count and a
filter for exactly those people. Do Not Disturb does not hold these back.

**Email.** The Tech Administration sets the one mail server every workspace uses in **/tech → Email server**: SMTP host, port, encryption
(STARTTLS, SSL/TLS or none for an internal relay), username, password, sender name and address, and an optional
reply-to. Presets fill in Google Workspace, Microsoft 365, Zoho, SendGrid and Amazon SES. The password is stored
encrypted with the server key (`CRM_ENCRYPTION_KEY`) and never shown again. "Send test email" reports the mail server's
answer. Workspace admins do not see it: their **Admin console → Email** shows whether email works, which attendance
violations are emailed, a test email and the log. Without a saved mail server, the server's own `SMTP_URL` is used (Mailpit in Docker Compose). Through it
go invites, password resets, attendance violation notices, HR emails, shift check-in reminders and message digests.
Each workspace's Email page lists its last 100 emails (90 days): who, subject, sent or failed and why. Bodies are never kept after
sending, so reset links are not stored. Changes are audited (`mail.settings.updated`, `mail.settings.removed`).

**Violation emails.** The worker checks every minute and emails each violation once to the person, everyone with the
HR role, and the leads of the person's teams. Owners, Admins and guests are not checked. Each kind can be turned off
under Admin console → Email:

- **Late check-in**: checked in after the shift's grace time.
- **No-show**: rostered, and the shift ended without a check-in.
- **Break overrun**: one break went past its type's limit, or all breaks went past the shift's break allowance.
  Only violations from the last 12 hours are emailed, so turning email on does not send a backlog.

**HR email.** HR (and Owners and Admins: permission `email.send`) write emails in **Admin console → Send email** to
chosen people, teams or everyone active. Each person gets their own copy starting with their name, signed with the
sender's name, role and address for replies. The worker sends them with retries (after 1, 5, 15 and 60 minutes). The
page shows each email with how many arrived. Every send is kept with its text and audited (`email.hr.sent`).

**Post-shift lock.** One hour after a rostered shift ends, anyone below Admin who is still checked in sees a full-screen
lock ("Your shift ended at … Access is locked. Contact HR/your admin if you need more time.") with Check out and Sign
out. The server refuses every other request (HTTP 423) and every chat or note write, so the lock is not only visual.
Checking out ends it. HR, Admins and the Owner see each person's lock time on the Team board and can **Extend** it (30
minutes to 4 hours) or **Unlock** it for the rest of that shift; both are audited and the person is told. Owners and
Admins are never locked, and people who check out on time never see it.

## Sign-in rules

- Only addresses on `ALLOWED_EMAIL_DOMAINS` (exact match, comma-separated) can sign up or sign in. Changing the list
  takes effect on the next sign-in.
- Accounts are created only from invite links. The public sign-up endpoint rejects everyone else.
- People can only invite to roles below their own; only the Tech Administration (or `bootstrap:owner`) can make someone
  a Super Admin.
- Deactivating a member removes their access to that workspace on their next request.
- No two-factor authentication (by decision for this deployment).

## Try it in GitHub Codespaces (temporary test copy)

Open https://codespaces.new/mcaresolution1-cyber/lifebpo-nightR?ref=claude/teamhub-phase-8-assistant (or
**Code → Codespaces** on a branch that has `.devcontainer`) and create the codespace. On its first start,
`infra/demo/codespace.sh` installs PostgreSQL and Redis, loads fake demo data and builds the app (about 5–10
minutes; watch the terminal). Nightrr then opens on forwarded port 3000. Sign in as `owner1@acme.test` or
`agent1@acme.test` with password `Demo-Password-123`. The link works only for you until you make port 3000
public (Ports tab → right-click → Port visibility → Public); then anyone with the link can open it. If the page
does not open, run `bash infra/demo/codespace.sh` in the codespace terminal. To get your own admin login, run
`bash infra/demo/add-admin.sh you@yourcompany.com "Your Company"` in the codespace terminal: it allows your email
domain, creates a workspace with you as Owner and prints a one-time link where you set your password. Stop or delete
the codespace when done: it uses your free Codespaces hours. The demo leaves out virus scanning and calls. Never put real data in it.

## Run with Docker Compose

```bash
cp .env.example .env
```

Edit `.env`: set `ALLOWED_EMAIL_DOMAINS`, `BETTER_AUTH_SECRET` (`openssl rand -base64 32`), `POSTGRES_PASSWORD`
(letters and digits only, e.g. `openssl rand -hex 24`) and `APP_URL`. For a server with a domain, also set
`SITE_ADDRESS` and `WEB_PORT=80` for automatic HTTPS. Then:

```bash
docker compose up -d --build
```

```bash
docker compose run --rm tools bootstrap-tech-admin --email you@yourcompany.com
```

Open the printed link, choose the password, sign in and create your workspaces from `/tech` (or, without the panel,
`docker compose run --rm tools bootstrap-owner --name "Your Company" --slug yourcompany --email you@yourcompany.com`).

Open http://localhost:3000 (or your `SITE_ADDRESS`). Caddy serves the app and forwards `/socket.io` to the realtime
service, so browsers use one origin. Files are stored in the `files` volume (or S3-compatible storage with
`STORAGE_DRIVER=s3`), never exposed directly: every download goes through the app's access check. They are scanned by ClamAV before anyone can open them. ClamAV downloads its signatures on first
start, which takes a few minutes; until then new files show "Checking file…". Set `FILE_SCANNING=off` to skip scanning.
For push notifications, generate VAPID keys once and put them in `.env` as `VAPID_PUBLIC_KEY` and
`VAPID_PRIVATE_KEY` (`npx web-push generate-vapid-keys`); keep them, since new keys sign every device out of push.
For calls and screen sharing, set `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` and `COMPOSE_PROFILES=calls` (see
`.env.example`); the call server is reached through Caddy at `/livekit`, with media on TCP 7881 and UDP 7882.
Browsers only allow push and installing the app over HTTPS (or on localhost). Open the printed link to create the owner account. Invite and reset emails go to Mailpit at http://localhost:8025 until you
set the mail server in the Tech panel (/tech → Email server), or point `SMTP_URL` at your relay. Mailpit listens on the server itself only.

**On a fresh server** (Ubuntu, x86-64 or ARM64, e.g. a free Oracle Cloud VM or a VPS), `infra/deploy/setup-server.sh`
does all of the above: it installs Docker, writes `.env` with generated secrets and push keys, starts the stack and
creates the owner invite. Step-by-step guide: [infra/deploy/README.md](infra/deploy/README.md).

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

`pnpm dev` starts the web app on :3000, the realtime service on :3001 and the file worker. To try file sharing, add `STORAGE_DRIVER=local`, `LOCAL_STORAGE_DIR=/absolute/path/for/files` and `FILE_SCANNING=off` (or run ClamAV
on `CLAMAV_HOST`); without storage settings the attach button is hidden and the worker only handles notifications. The seed creates workspace `demo` with 38
fake people and channels `#general`, `#announcements` and `#medicare-night-shift`. Sign in as `owner1@acme.test` (or `admin1`, `hr1`, `hod1`, `manager1`,
`teamlead1`, `agent1`, `guest1`) with password `Demo-Password-123`; `tech@acme.test` is the Tech Administration
(`/tech`). Without `SMTP_URL`, emails are printed to the dev
server log. To see realtime chat, sign in as two people in two browser profiles (or a normal and a private window).

## Checks

```bash
pnpm lint && pnpm typecheck && pnpm test
```

```bash
pnpm e2e
```

Unit and integration tests use the `teamhub_test`, `teamhub_rt_test` and `teamhub_worker_test` databases and Redis
databases 15 and 13; e2e tests use `teamhub_e2e` and Redis database 14, and start the app, the realtime service and the
worker (files on local disk, scanning off). Databases are reset on each run (override with `TEST_DATABASE_URL`,
`REALTIME_TEST_DATABASE_URL`, `WORKER_TEST_DATABASE_URL`, `E2E_DATABASE_URL`, `TEST_REDIS_URL`, `E2E_REDIS_URL`). The S3
storage test runs when `TEST_S3_ENDPOINT` points at an S3 emulator (CI uses moto).

## Layout

```
apps/web               Next.js app (App Router): auth, pages, chat UI, JSON API under /api/w/[slug]
apps/realtime          Socket.IO service: auth from the session cookie, rooms, presence, typing, receipts
apps/worker            BullMQ worker: virus scanning, image previews, notification fan-out (Web Push), email digests
packages/core          Domain services and authorization, shared by every app
packages/db            Prisma schema, migrations and client
packages/realtime-bus  Publishes events to sockets from the web app (via Redis) or the socket service
infra/                 Dockerfile, Caddyfile, deploy/ (server setup script and guide)
docs/           Design plan
```
