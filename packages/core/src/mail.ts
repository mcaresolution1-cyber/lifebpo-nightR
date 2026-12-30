import { type EmailStatus, prisma } from "@teamhub/db";
import nodemailer, { type Transporter } from "nodemailer";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, assertCan, can } from "./context";
import { decryptJson, encryptJson } from "./crm/crypto";
import { forbidden, invalid } from "./errors";

/**
 * Email. One mail server for every workspace, set by the Tech Administration (/tech → Email); without one, the
 * server's SMTP_URL is used (Mailpit in local Docker Compose). Workspaces choose only which notices are emailed. Every email is logged (who, subject, sent or why not) without its body.
 * Emails that do not need an answer at once (HR emails, violation notices) go through an outbox the worker sends,
 * with retries.
 */

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Sender name shown instead of the configured one (a partner agency's name); the address stays the same. */
  fromName?: string;
}

/** What an email is, for the log. */
export interface SendContext {
  workspaceId?: string | null;
  /** invite, reset, test, hr, violation, shift, digest */
  kind?: string;
  toUserId?: string | null;
  createdById?: string | null;
}

export const MAIL_SECURITY = ["starttls", "ssl", "none"] as const;
export type MailSecurity = (typeof MAIL_SECURITY)[number];

type Outgoing = Mail & { from: string; replyTo?: string };

interface Resolved {
  send(mail: Outgoing): Promise<void>;
  from: string;
  replyTo?: string;
}

const cache = new Map<string, { key: string; transporter: Transporter }>();
let serverTransport: Transporter | null = null;
let override: ((mail: Outgoing) => Promise<void>) | null = null;

/** Tests only: capture emails instead of sending them (also stands in for the server's SMTP_URL). */
export function setMailTransportForTests(fn: ((mail: Outgoing) => Promise<void>) | null) {
  override = fn;
}

const quoteName = (name: string) => `"${name.replace(/["\\\r\n]/g, "")}"`;
/** The configured sender with another display name: "Name" <address>. */
const renamed = (from: string, name?: string) =>
  name ? `${quoteName(name)} <${/<([^>]+)>/.exec(from)?.[1] ?? from.trim()}>` : from;
const SERVER_FROM = () => process.env.MAIL_FROM ?? "Nightrr <no-reply@localhost>";
const via = (t: Transporter) => async (m: Outgoing) => {
  await t.sendMail(m);
};

const PLATFORM = "default";

/** The mail server: the one the Tech Administration set up (every workspace sends through it), else SMTP_URL. */
async function resolve(_workspaceId?: string | null): Promise<Resolved | null> {
  const s = await prisma.platformMailSettings.findUnique({ where: { id: PLATFORM } });
  if (s?.enabled) {
    const from = `${quoteName(s.fromName)} <${s.fromEmail}>`;
    const replyTo = s.replyTo || undefined;
    if (override) return { send: override, from, replyTo };
    const key = s.updatedAt.toISOString();
    let hit = cache.get(PLATFORM);
    if (!hit || hit.key !== key) {
      hit?.transporter.close();
      const pass = s.passwordEnc ? decryptJson<string>(s.passwordEnc) : "";
      hit = {
        key,
        transporter: nodemailer.createTransport({
          host: s.host,
          port: s.port,
          secure: s.security === "ssl",
          requireTLS: s.security === "starttls",
          ignoreTLS: s.security === "none",
          auth: s.username ? { user: s.username, pass } : undefined,
          tls: { minVersion: "TLSv1.2" },
          connectionTimeout: 15_000,
          greetingTimeout: 15_000,
          socketTimeout: 30_000,
        }),
      };
      cache.set(PLATFORM, hit);
    }
    return { send: via(hit.transporter), from, replyTo };
  }
  if (override) return { send: override, from: SERVER_FROM() };
  const url = process.env.SMTP_URL;
  if (!url) return null;
  serverTransport ??= nodemailer.createTransport(url);
  return { send: via(serverTransport), from: SERVER_FROM() };
}

/** The workspace someone belongs to, for the log of emails sent without one (password resets, digests). */
async function workspaceForEmail(email: string): Promise<string | null> {
  const m = await prisma.workspaceMember.findFirst({
    where: { user: { email: email.toLowerCase() }, status: "ACTIVE" },
    select: { workspaceId: true },
    orderBy: { createdAt: "asc" },
  });
  return m?.workspaceId ?? null;
}

/** Whether email can be sent (the platform mail server, or the server's SMTP_URL). */
export async function mailReady(workspaceId: string | null | undefined): Promise<boolean> {
  return (await resolve(workspaceId)) !== null;
}

/** Whether the server itself has a mail server (SMTP_URL). */
export function mailConfigured(): boolean {
  return Boolean(process.env.SMTP_URL) || override !== null;
}

const LOG_SKIPPED = new Set(["invite", "reset", "test"]);

const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

async function record(ctx: SendContext & { workspaceId: string | null }, mail: Mail, status: EmailStatus, error?: string) {
  if (!ctx.workspaceId) return;
  await prisma.emailMessage
    .create({
      data: {
        workspaceId: ctx.workspaceId,
        kind: ctx.kind ?? "notification",
        toEmail: mail.to,
        toUserId: ctx.toUserId ?? null,
        subject: mail.subject.slice(0, 300),
        status,
        attempts: status === "SKIPPED" ? 0 : 1,
        error: error ?? null,
        createdById: ctx.createdById ?? null,
        sentAt: status === "SENT" ? new Date() : null,
      },
    })
    .catch((e: unknown) => console.error("[mail] could not log email:", short(e)));
}

/**
 * Sends one email now, through the platform mail server or the server's SMTP_URL, and logs it (without the body).
 * With neither, nothing is sent ({ delivered: false }); in development the email is printed so links still work.
 * A failure from the mail server is logged and thrown.
 */
export async function sendMail(mail: Mail, ctx: SendContext = {}): Promise<{ delivered: boolean }> {
  const workspaceId = ctx.workspaceId ?? (await workspaceForEmail(mail.to));
  const t = await resolve(workspaceId);
  if (!t) {
    if (process.env.NODE_ENV !== "production") {
      console.info(`[mail:dev] no mail server set up, not sending.\nTo: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
    }
    // Logged only when someone is waiting on it; automatic reminders and digests just skip quietly.
    if (ctx.kind && LOG_SKIPPED.has(ctx.kind)) await record({ ...ctx, workspaceId }, mail, "SKIPPED", "Email is not set up.");
    return { delivered: false };
  }
  try {
    const { fromName, ...rest } = mail;
    await t.send({ ...rest, from: renamed(t.from, fromName), replyTo: t.replyTo });
  } catch (e) {
    await record({ ...ctx, workspaceId }, mail, "FAILED", short(e));
    throw e;
  }
  await record({ ...ctx, workspaceId }, mail, "SENT");
  return { delivered: true };
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A plain branded email: heading, paragraphs (blank lines split them), optional button. */
export function simpleHtml(heading: string, body: string, cta?: { label: string; url: string }) {
  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => `<p style="line-height:1.5">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
  return `<!doctype html><html><body style="font-family:system-ui,sans-serif;color:#1f2933;max-width:560px;margin:24px auto">
<h2 style="color:#0f766e">${escapeHtml(heading)}</h2>${paragraphs}
${cta ? `<p><a href="${escapeHtml(cta.url)}" style="background:#0f766e;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">${escapeHtml(cta.label)}</a></p><p style="font-size:12px;color:#61707d">Or open: ${escapeHtml(cta.url)}</p>` : ""}
</body></html>`;
}

// ───────────────────────── outbox ─────────────────────────

export interface QueuedMail extends Mail {
  workspaceId: string;
  kind: string;
  toUserId?: string | null;
  createdById?: string | null;
  hrEmailId?: string | null;
}

/** Puts emails in the outbox; the worker sends them within seconds. */
export async function queueEmails(mails: QueuedMail[]): Promise<number> {
  if (!mails.length) return 0;
  const { count } = await prisma.emailMessage.createMany({
    data: mails.map((m) => ({
      workspaceId: m.workspaceId,
      kind: m.kind,
      toEmail: m.to,
      toUserId: m.toUserId ?? null,
      subject: m.subject.slice(0, 300),
      text: m.text,
      html: m.html ?? "",
      createdById: m.createdById ?? null,
      hrEmailId: m.hrEmailId ?? null,
    })),
  });
  return count;
}

const RETRY_MINUTES = [1, 5, 15, 60];
export const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;
const LOG_DAYS = 90;

/**
 * Sends what is due in the outbox (the worker runs this every 15 seconds; several workers may run it safely:
 * each email is claimed before it is sent). Failures are retried after 1, 5, 15 and 60 minutes.
 */
export async function runOutbox(now = new Date(), batch = 50): Promise<{ sent: number; failed: number }> {
  const due = await prisma.emailMessage.findMany({
    where: { status: "QUEUED", nextTryAt: { lte: now } },
    orderBy: { createdAt: "asc" },
    take: batch,
  });
  let sent = 0;
  let failed = 0;
  for (const m of due) {
    const attempt = m.attempts + 1;
    const claimed = await prisma.emailMessage.updateMany({
      where: { id: m.id, status: "QUEUED", attempts: m.attempts },
      data: { attempts: attempt, nextTryAt: new Date(now.getTime() + 10 * 60_000) },
    });
    if (!claimed.count) continue;
    const t = await resolve(m.workspaceId);
    if (!t) {
      await prisma.emailMessage.update({
        where: { id: m.id },
        data: { status: "FAILED", error: "Email is not set up.", text: "", html: "" },
      });
      failed++;
      continue;
    }
    try {
      await t.send({
        from: t.from,
        replyTo: t.replyTo,
        to: m.toEmail,
        subject: m.subject,
        text: m.text,
        html: m.html || undefined,
      });
      await prisma.emailMessage.update({
        where: { id: m.id },
        data: { status: "SENT", sentAt: new Date(), error: null, text: "", html: "" },
      });
      sent++;
    } catch (e) {
      const final = attempt >= MAX_ATTEMPTS;
      await prisma.emailMessage.update({
        where: { id: m.id },
        data: final
          ? { status: "FAILED", error: short(e), text: "", html: "" }
          : { error: short(e), nextTryAt: new Date(now.getTime() + RETRY_MINUTES[attempt - 1]! * 60_000) },
      });
      if (final) failed++;
    }
  }
  // By the wall clock (not `now`), so a run for another moment never clears today's log.
  await prisma.emailMessage.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - LOG_DAYS * 86_400_000) } } });
  return { sent, failed };
}

// ───────────────────────── mail server (Tech Administration → Email) ─────────────────────────

export interface MailSettingsDTO {
  configured: boolean;
  enabled: boolean;
  host: string;
  port: number;
  security: MailSecurity;
  username: string;
  hasPassword: boolean;
  fromName: string;
  fromEmail: string;
  replyTo: string;
  updatedAt: string | null;
  /** The server has its own SMTP_URL, used while no mail server is saved here. */
  serverFallback: boolean;
  /** The server can store the password (it has an encryption key). */
  canStorePassword: boolean;
}

/** Who changes the mail server: the Tech Administration (see platform.ts). */
export interface MailAdmin {
  userId: string;
  ip?: string | null;
}

function keyPresent(): boolean {
  try {
    encryptJson("");
    return true;
  } catch {
    return false;
  }
}

export async function getPlatformMailSettings(_admin: MailAdmin): Promise<MailSettingsDTO> {
  const s = await prisma.platformMailSettings.findUnique({ where: { id: PLATFORM } });
  return {
    configured: !!s,
    enabled: s?.enabled ?? true,
    host: s?.host ?? "",
    port: s?.port ?? 587,
    security: (s?.security as MailSecurity) ?? "starttls",
    username: s?.username ?? "",
    hasPassword: !!s?.passwordEnc,
    fromName: s?.fromName ?? "",
    fromEmail: s?.fromEmail ?? "",
    replyTo: s?.replyTo ?? "",
    updatedAt: s?.updatedAt.toISOString() ?? null,
    serverFallback: Boolean(process.env.SMTP_URL),
    canStorePassword: keyPresent(),
  };
}

const email = z.string().trim().toLowerCase().email().max(254);
const settingsInput = z.object({
  enabled: z.boolean(),
  host: z
    .string()
    .trim()
    .min(1, "Enter the mail server's address.")
    .max(253)
    .regex(/^[a-zA-Z0-9.-]+$/, "Enter a host name such as smtp.gmail.com, without http:// or a port."),
  port: z.number().int().min(1).max(65535),
  security: z.enum(MAIL_SECURITY),
  username: z.string().trim().max(254),
  /** Absent: keep the saved password. Empty: remove it. */
  password: z.string().max(500).optional(),
  fromName: z.string().trim().min(1, "Enter the sender name.").max(100),
  fromEmail: email,
  replyTo: z.union([email, z.literal("")]),
});

export async function savePlatformMailSettings(admin: MailAdmin, input: unknown): Promise<MailSettingsDTO> {
  const parsed = settingsInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid settings.");
  const { password, ...rest } = parsed.data;
  let passwordEnc: string | null | undefined;
  if (password !== undefined) {
    if (password && !keyPresent()) {
      throw invalid("The server cannot store passwords: it has no encryption key (CRM_ENCRYPTION_KEY).");
    }
    passwordEnc = password ? encryptJson(password) : null;
  }
  await prisma.$transaction(async (tx) => {
    await tx.platformMailSettings.upsert({
      where: { id: PLATFORM },
      create: { id: PLATFORM, ...rest, passwordEnc: passwordEnc ?? null, updatedById: admin.userId },
      update: { ...rest, ...(passwordEnc !== undefined ? { passwordEnc } : {}), updatedById: admin.userId },
    });
    await appendAudit(tx, {
      workspaceId: null,
      actorId: admin.userId,
      action: "mail.settings.updated",
      targetType: "platform",
      targetId: PLATFORM,
      ip: admin.ip,
      meta: { ...rest, password: password === undefined ? "kept" : password ? "changed" : "removed" },
    });
  });
  return getPlatformMailSettings(admin);
}

/** Removes the mail server: the server's SMTP_URL is used again, if it has one. */
export async function deletePlatformMailSettings(admin: MailAdmin): Promise<MailSettingsDTO> {
  await prisma.$transaction(async (tx) => {
    await tx.platformMailSettings.deleteMany({ where: { id: PLATFORM } });
    await appendAudit(tx, {
      workspaceId: null,
      actorId: admin.userId,
      action: "mail.settings.removed",
      targetType: "platform",
      targetId: PLATFORM,
      ip: admin.ip,
    });
  });
  cache.get(PLATFORM)?.transporter.close();
  cache.delete(PLATFORM);
  return getPlatformMailSettings(admin);
}

/** Sends a test email (to `to`, else the admin) through the platform mail server and reports its answer. */
export async function sendPlatformTestEmail(
  admin: MailAdmin,
  input: unknown,
): Promise<{ ok: boolean; to: string; error?: string }> {
  const parsed = z.object({ to: z.union([email, z.literal("")]).optional() }).safeParse(input ?? {});
  if (!parsed.success) throw invalid("Enter a valid email address.");
  const me = await prisma.user.findUniqueOrThrow({ where: { id: admin.userId }, select: { email: true } });
  const to = parsed.data.to || me.email;
  const body =
    "This is a test email from the Nightrr Tech Administration. Email is working: invites, password resets, violation notices and HR emails will be delivered for every workspace.";
  try {
    const { delivered } = await sendMail(
      { to, subject: "Test email from Nightrr", text: body, html: simpleHtml("Email is working", body) },
      { workspaceId: null, kind: "test", createdById: admin.userId },
    );
    return delivered ? { ok: true, to } : { ok: false, to, error: "Email is not set up: save a mail server first." };
  } catch (e) {
    return { ok: false, to, error: short(e) };
  }
}

// ───────────────────────── workspace email choices (Admin console → Email) ─────────────────────────

export interface WorkspaceEmailDTO {
  violationLate: boolean;
  violationNoShow: boolean;
  violationBreak: boolean;
  /** Email can be sent: the Tech Administration set up a mail server (or the server has SMTP_URL). */
  ready: boolean;
  /** The sender people see, from the platform mail server. */
  from: string | null;
}

export async function getWorkspaceEmail(actor: Actor): Promise<WorkspaceEmailDTO> {
  assertCan(actor, "workspace.manage");
  const [s, t] = await Promise.all([
    prisma.mailSettings.findUnique({ where: { workspaceId: actor.workspaceId } }),
    resolve(actor.workspaceId),
  ]);
  return {
    violationLate: s?.violationLate ?? true,
    violationNoShow: s?.violationNoShow ?? true,
    violationBreak: s?.violationBreak ?? true,
    ready: t !== null,
    from: t?.from ?? null,
  };
}

const choicesInput = z.object({ violationLate: z.boolean(), violationNoShow: z.boolean(), violationBreak: z.boolean() });

/** Which attendance violations this workspace emails. The mail server itself is set by the Tech Administration. */
export async function saveWorkspaceEmail(actor: Actor, input: unknown): Promise<WorkspaceEmailDTO> {
  assertCan(actor, "workspace.manage");
  const parsed = choicesInput.safeParse(input);
  if (!parsed.success) throw invalid("Invalid settings.");
  await prisma.$transaction(async (tx) => {
    await tx.mailSettings.upsert({
      where: { workspaceId: actor.workspaceId },
      // The row's server columns are no longer used: the platform mail server sends every workspace's email.
      create: {
        workspaceId: actor.workspaceId,
        host: "",
        fromName: "",
        fromEmail: "",
        ...parsed.data,
        updatedById: actor.userId,
      },
      update: { ...parsed.data, updatedById: actor.userId },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "mail.choices.updated",
      targetType: "workspace",
      targetId: actor.workspaceId,
      ip: actor.ip,
      meta: parsed.data,
    });
  });
  return getWorkspaceEmail(actor);
}

/** Sends a test email (to me unless another address is given) and reports the mail server's answer. */
export async function sendTestEmail(actor: Actor, input: unknown): Promise<{ ok: boolean; to: string; error?: string }> {
  assertCan(actor, "workspace.manage");
  const parsed = z.object({ to: z.union([email, z.literal("")]).optional() }).safeParse(input ?? {});
  if (!parsed.success) throw invalid("Enter a valid email address.");
  const me = await prisma.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { email: true, name: true } });
  const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: actor.workspaceId }, select: { name: true } });
  const to = parsed.data.to || me.email;
  const body = `This is a test email from ${ws.name}, sent by ${me.name}. Email is working: invites, password resets, violation notices and HR emails will be delivered.`;
  try {
    const { delivered } = await sendMail(
      { to, subject: `Test email from ${ws.name}`, text: body, html: simpleHtml("Email is working", body) },
      { workspaceId: actor.workspaceId, kind: "test", createdById: actor.userId },
    );
    return delivered
      ? { ok: true, to }
      : { ok: false, to, error: "Email is not set up yet. Ask your Tech Administration to set up the mail server." };
  } catch (e) {
    return { ok: false, to, error: short(e) };
  }
}

// ───────────────────────── log ─────────────────────────

export interface EmailLogDTO {
  id: string;
  kind: string;
  to: string;
  subject: string;
  status: EmailStatus;
  attempts: number;
  error: string | null;
  createdAt: string;
  sentAt: string | null;
}

/** Recent emails: everything for admins; HR (email.send) sees HR emails and violation notices. */
export async function listEmailLog(actor: Actor, input: { kind?: string; take?: number } = {}): Promise<EmailLogDTO[]> {
  const admin = can(actor, "workspace.manage");
  if (!admin && !can(actor, "email.send")) throw forbidden();
  const allowed = admin ? null : ["hr", "violation"];
  const kind = input.kind && /^[a-z_]{1,20}$/.test(input.kind) ? input.kind : undefined;
  if (kind && allowed && !allowed.includes(kind)) throw forbidden();
  const rows = await prisma.emailMessage.findMany({
    where: { workspaceId: actor.workspaceId, kind: kind ?? (allowed ? { in: allowed } : undefined) },
    orderBy: { createdAt: "desc" },
    take: Math.min(input.take ?? 100, 200),
  });
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    to: r.toEmail,
    subject: r.subject,
    status: r.status,
    attempts: r.attempts,
    error: r.error,
    createdAt: r.createdAt.toISOString(),
    sentAt: r.sentAt?.toISOString() ?? null,
  }));
}
