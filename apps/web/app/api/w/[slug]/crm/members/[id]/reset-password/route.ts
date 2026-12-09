import { appendAudit, manageableCrmMember } from "@teamhub/core";
import { prisma } from "@teamhub/db";
import { auth } from "@/lib/auth";
import { crmRoute } from "@/lib/crm";

/** Emails the person a password-reset link (they choose the new password themselves). */
export const POST = crmRoute<{ slug: string; id: string }>(async ({ actor, params }) => {
  const m = await manageableCrmMember(actor, params.id);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: m.userId }, select: { email: true } });
  await auth.api.requestPasswordReset({ body: { email: user.email, redirectTo: "/reset-password" } });
  await prisma.$transaction((tx) =>
    appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.password_reset_sent",
      targetType: "crm_member",
      targetId: m.id,
      ip: actor.ip,
    }),
  );
  return { ok: true };
});
