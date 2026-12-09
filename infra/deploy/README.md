# Deploying TeamHub on a free Oracle Cloud server

Oracle Cloud's **Always Free** tier includes an ARM virtual machine with up to 4 CPUs and 24 GB of memory, enough
to run the whole TeamHub stack (app, live updates, worker, PostgreSQL, Redis and the ClamAV virus scanner). The same
steps work on any Ubuntu 22.04 / 24.04 server with at least 4 GB of memory, such as a Hostinger VPS; skip to step 4.

Time needed: about 30 minutes, most of it waiting for the first build.

## 1. Create the server

1. Sign up at <https://cloud.oracle.com>. A card is needed to verify the account; Always Free resources are not
   charged. Pick a home region close to your team (it cannot be changed later).
2. In the console: **Compute → Instances → Create instance**.
   - **Image**: Canonical Ubuntu 24.04.
   - **Shape**: Change shape → Ampere → **VM.Standard.A1.Flex**, 2 OCPUs and 12 GB memory (within the free limit of
     4 OCPUs and 24 GB in total).
   - **Networking**: keep the defaults (a new virtual cloud network with a public subnet) and make sure
     _Assign a public IPv4 address_ is on.
   - **SSH keys**: download the generated private key, or paste your own public key.
   - Create. If it says _Out of capacity_, choose another availability domain, or try again later.
3. Note the instance's **public IP address**.

## 2. Open the web and call ports in Oracle's firewall

**Networking → Virtual cloud networks →** your network **→ Security → Default security list → Add ingress rules**:

| Source CIDR | IP protocol | Destination port |
| ----------- | ----------- | ---------------- |
| `0.0.0.0/0` | TCP         | `80`             |
| `0.0.0.0/0` | TCP         | `443`            |
| `0.0.0.0/0` | TCP         | `7881`           |
| `0.0.0.0/0` | UDP         | `7882`           |

80 and 443 are the app; 7881 and 7882 carry call audio, video and screen sharing. Do not open any other port.
The setup script opens the same ports in the server's own firewall.

## 3. Get a free domain name (for HTTPS)

Push notifications and installing the app only work over HTTPS, which needs a domain name.

1. Sign in at <https://www.duckdns.org> and create a subdomain, for example `yourteam` → `yourteam.duckdns.org`.
2. Set its **current ip** to the server's public IP and click _update ip_.

Using your own domain instead: add an `A` record pointing at the server's IP.

You can skip this and use the bare IP address over plain HTTP: chat works, but push notifications and installing the
app do not.

## 4. Run the setup script

Connect to the server (`ubuntu` is the user on Oracle's Ubuntu images):

```bash
ssh -i path/to/private.key ubuntu@SERVER_IP
```

Download TeamHub and run the setup:

```bash
git clone -b claude/teamhub-phase-4 https://github.com/mcaresolution1-cyber/lifebpo-nightR.git teamhub
```

```bash
cd teamhub && sudo bash infra/deploy/setup-server.sh
```

It asks for:

- the domain from step 3 (leave empty to use the IP address),
- your company email domain(s), which are the only addresses allowed to sign in,
- an SMTP address for sending invite emails (optional, see below),
- after the build: the workspace name, its short address, and the owner's email.

It then installs Docker, writes `.env` with fresh passwords and push keys, builds and starts everything, and prints a
**one-time owner invite link**. Open it to create the owner account, then invite your team from _Members and
invites_.

The first build takes 5–15 minutes. Running the script again is safe: it keeps the existing `.env` and data.

## Sending email

Invites and password resets are emails. Without an SMTP server they are kept in Mailpit on the server instead. To
read them, open a tunnel from your computer and visit <http://localhost:8025>:

```bash
ssh -i path/to/private.key -L 8025:localhost:8025 ubuntu@SERVER_IP
```

To send real email, put an SMTP URL in `.env` (`SMTP_URL='smtps://user:password@smtp.example.com:465'`) and run
`docker compose up -d`. Free options for testing: Brevo's free plan, or a Gmail account with an app password
(`smtps://you%40gmail.com:APP_PASSWORD@smtp.gmail.com:465`).

## Everyday commands

Run these in the `teamhub` folder on the server.

| What                      | Command                                        |
| ------------------------- | ---------------------------------------------- |
| Status of every service   | `docker compose ps`                            |
| Logs                      | `docker compose logs -f web worker realtime`   |
| Update to the newest code | `git pull && docker compose up -d --build`     |
| Stop / start              | `docker compose stop` / `docker compose start` |
| Back up right now         | `docker compose exec backup /backup/backup.sh` |
| List backups              | `ls backups/`                                  |

## Backups and restore

The `backup` service saves the database and uploaded files every night at 02:30 into `backups/<date>/`
(`db.dump`, `files.tar.gz` and a checksum file) and keeps 14 days (`BACKUP_AT`, `BACKUP_KEEP_DAYS` in `.env`).
**Copy that folder off the server** regularly, for example to your PC with
`scp -r ubuntu@<server-ip>:teamhub/backups ./teamhub-backups`, or to object storage: a backup on the same machine
does not survive losing the machine. **Also keep a copy of `.env`** somewhere safe and separate: its
`CRM_ENCRYPTION_KEY` is needed to read Closer CRM client data, and a restored database is unreadable without it.
Every CI run restores a fresh backup into an empty database and compares every
table, so the procedure below is tested continuously.

To restore (this replaces all current data):

```bash
docker compose stop web realtime worker
```

```bash
docker compose run --rm -e RESTORE_CONFIRM=yes --entrypoint /backup/restore.sh backup /backups/<date>
```

```bash
docker compose start web realtime worker
```

## Notes

- **Data**: messages live in the `pgdata` volume and uploaded files in the `files` volume. Back them up before
  deleting the server.
- **Memory**: on servers with less than 6 GB, the script turns virus scanning off (`FILE_SCANNING=off`), because
  ClamAV alone needs 1.5–3 GB. Files are then available as soon as they are uploaded.
- **Oracle idle reclaim**: Oracle may stop Always Free instances whose CPU, network and (on ARM) memory use all stay
  under 20% for 7 days. The running stack normally uses more memory than that; upgrading the account to
  pay-as-you-go (Always Free resources stay free) removes the rule.
- **Test server**: a free VM has no support or uptime guarantee. For production, use a paid server and S3-compatible
  file storage with backups (`STORAGE_DRIVER=s3` in `.env`).
