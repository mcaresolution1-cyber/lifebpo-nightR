import { prisma, type Role } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, assertCan } from "./context";
import { invalid } from "./errors";
import { mailReady, queueEmails, simpleHtml } from "./mail";
import { ROLE_LABEL } from "./permissions";

/**
 * HR email: HR (and Owners and Admins, by the email.send permission) write an email in the app and send it to
 * chosen people, teams or everyone. Each person gets their own copy (nobody sees the other recipients); the worker
 * sends them through the workspace's mail server. Every send is kept with its text and audited.
 */

export const HR_EMAIL_MAX_RECIPIENTS = 2000;

export interface HrAudienceDTO {
  people: { userId: string; name: string; email: string; role: Role }[];
  teams: { id: string; name: string; kind: string; memberIds: string[] }[];
}

/** Who HR can write to: active people (not bots) and teams. */
export async function hrEmailAudience(actor: Actor): Promise<HrAudienceDTO> {
  assertCan(actor, "email.send");
  const [people, teams] = await Promise.all([
    prisma.workspaceMember.findMany({
      where: { workspaceId: actor.workspaceId, status: "ACTIVE", user: { isActive: true, isBot: false } },
      select: { userId: true, role: true, user: { select: { name: true, email: true } } },
      orderBy: { user: { name: "asc" } },
    }),
    prisma.team.findMany({
      where: { workspaceId: actor.workspaceId },
      select: { id: true, name: true, kind: true, members: { select: { userId: true } } },
      orderBy: [{ kind: "asc" }, { name: "asc" }],
    }),
  ]);
  return {
    people: people.map((p) => ({ userId: p.userId, name: p.user.name, email: p.user.email, role: p.role })),
    teams: teams.map((t) => ({ id: t.id, name: t.name, kind: t.kind, memberIds: t.members.map((m) => m.userId) })),
  };
}

const id = z.string().min(1).max(64);
const sendInput = z
  .object({
    everyone: z.boolean().default(false),
    userIds: z.array(id).max(HR_EMAIL_MAX_RECIPIENTS).default([]),
    teamIds: z.array(z.string().uuid()).max(200).default([]),
    subject: z
      .string()
      .trim()
      .min(1, "Write a subject.")
      .max(200)
      .transform((s) => s.replace(/[\r\n]+/g, " ")),
    body: z.string().trim().min(1, "Write the message.").max(20_000),
  })
  .refine((v) => v.everyone || v.userIds.length || v.teamIds.length, "Choose who to send it to.");

/** Sends an HR email: queues one copy per person. Returns how many people it goes to. */
export async function sendHrEmail(actor: Actor, input: unknown): Promise<{ id: string; recipients: number }> {
  assertCan(actor, "email.send");
  const parsed = sendInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid email.");
  const { everyone, userIds, teamIds, subject, body } = parsed.data;
  if (!(await mailReady(actor.workspaceId))) {
    throw invalid("Email is not set up. A Super Admin or Admin sets the mail server in Admin console → Email.");
  }
  const fromTeams = teamIds.length
    ? (
        await prisma.teamMember.findMany({
          where: { teamId: { in: teamIds }, team: { workspaceId: actor.workspaceId } },
          select: { userId: true },
        })
      ).map((m) => m.userId)
    : [];
  const wanted = new Set([...userIds, ...fromTeams]);
  const recipients = await prisma.workspaceMember.findMany({
    where: {
      workspaceId: actor.workspaceId,
      status: "ACTIVE",
      user: { isActive: true, isBot: false },
      ...(everyone ? {} : { userId: { in: [...wanted] } }),
    },
    select: { userId: true, user: { select: { name: true, email: true } } },
    take: HR_EMAIL_MAX_RECIPIENTS + 1,
  });
  if (!recipients.length) throw invalid("Nobody to send to: the people you chose are not active members.");
  if (recipients.length > HR_EMAIL_MAX_RECIPIENTS) {
    throw invalid(`An email can go to at most ${HR_EMAIL_MAX_RECIPIENTS} people.`);
  }
  const [sender, ws] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { name: true, email: true } }),
    prisma.workspace.findUniqueOrThrow({ where: { id: actor.workspaceId }, select: { name: true } }),
  ]);
  const signature = `${sender.name}, ${ROLE_LABEL[actor.role]} · ${ws.name}\nReplies: ${sender.email}`;
  const record = await prisma.$transaction(async (tx) => {
    const r = await tx.hrEmail.create({
      data: {
        workspaceId: actor.workspaceId,
        sentById: actor.userId,
        subject,
        body,
        audience: everyone ? { everyone: true } : { userIds, teamIds },
        recipients: recipients.length,
      },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "email.hr.sent",
      targetType: "hr_email",
      targetId: r.id,
      meta: { subject, recipients: recipients.length, everyone, teams: teamIds.length, people: userIds.length },
    });
    return r;
  });
  await queueEmails(
    recipients.map((p) => {
      const hello = `Hello ${p.user.name},`;
      return {
        workspaceId: actor.workspaceId,
        kind: "hr",
        to: p.user.email,
        toUserId: p.userId,
        subject,
        text: `${hello}\n\n${body}\n\n— ${signature}`,
        html: simpleHtml(subject, `${hello}\n\n${body}\n\n— ${signature}`),
        createdById: actor.userId,
        hrEmailId: record.id,
      };
    }),
  );
  return { id: record.id, recipients: recipients.length };
}

export interface HrEmailDTO {
  id: string;
  subject: string;
  body: string;
  sentBy: string;
  createdAt: string;
  recipients: number;
  sent: number;
  failed: number;
  pending: number;
}

/** Emails HR sent, newest first, with how many were delivered. */
export async function listHrEmails(actor: Actor): Promise<HrEmailDTO[]> {
  assertCan(actor, "email.send");
  const rows = await prisma.hrEmail.findMany({
    where: { workspaceId: actor.workspaceId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  if (!rows.length) return [];
  const [counts, senders] = await Promise.all([
    prisma.emailMessage.groupBy({
      by: ["hrEmailId", "status"],
      where: { hrEmailId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    }),
    prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.sentById))] } }, select: { id: true, name: true } }),
  ]);
  const nameOf = new Map(senders.map((u) => [u.id, u.name]));
  return rows.map((r) => {
    const of = (s: string) => counts.find((c) => c.hrEmailId === r.id && c.status === s)?._count._all ?? 0;
    return {
      id: r.id,
      subject: r.subject,
      body: r.body,
      sentBy: nameOf.get(r.sentById) ?? "Someone",
      createdAt: r.createdAt.toISOString(),
      recipients: r.recipients,
      sent: of("SENT"),
      failed: of("FAILED"),
      pending: of("QUEUED"),
    };
  });
}
