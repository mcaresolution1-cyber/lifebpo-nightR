import { prisma } from "@teamhub/db";
import { appendAudit } from "./audit";
import { getStorage } from "./files/storage";

const BATCH = 500;

/**
 * Deletes messages older than each conversation's retention period (the channel's own, else the workspace's),
 * with their reactions, pins and files. A thread is kept while it has replies newer than the cutoff.
 * Run daily by the worker. Each conversation that lost messages gets an audit entry.
 */
export async function runRetention(now = new Date()): Promise<number> {
  const convs = await prisma.conversation.findMany({
    where: { OR: [{ retentionDays: { not: null } }, { workspace: { retentionDays: { not: null } } }] },
    select: { id: true, workspaceId: true, retentionDays: true, workspace: { select: { retentionDays: true } } },
  });
  const storage = getStorage();
  let total = 0;
  for (const c of convs) {
    const days = c.retentionDays ?? c.workspace.retentionDays;
    if (!days) continue;
    const cutoff = new Date(now.getTime() - days * 86_400_000);
    let deleted = 0;
    for (;;) {
      const batch = await prisma.$queryRaw<{ id: string }[]>`
        SELECT m."id" FROM "messages" m
        WHERE m."conversationId" = ${c.id}::uuid AND m."createdAt" < ${cutoff}
          AND NOT EXISTS (SELECT 1 FROM "messages" r WHERE r."parentId" = m."id" AND r."createdAt" >= ${cutoff})
          AND NOT EXISTS (SELECT 1 FROM "calls" k WHERE k."messageId" = m."id" AND k."endedAt" IS NULL)
        ORDER BY m."createdAt" LIMIT ${BATCH}`;
      if (batch.length === 0) break;
      const ids = batch.map((b) => b.id);
      const files = await prisma.attachment.findMany({
        where: { OR: [{ messageId: { in: ids } }, { message: { parentId: { in: ids } } }] },
        select: { storageKey: true, thumbKey: true },
      });
      const { count } = await prisma.message.deleteMany({ where: { id: { in: ids } } });
      deleted += count;
      if (storage) {
        for (const f of files) {
          for (const key of [f.storageKey, f.thumbKey]) {
            if (key) await storage.delete(key).catch(() => {});
          }
        }
      }
      if (batch.length < BATCH) break;
    }
    if (deleted) {
      total += deleted;
      await prisma.$transaction((tx) =>
        appendAudit(tx, {
          workspaceId: c.workspaceId,
          actorId: null,
          action: "retention.messages_deleted",
          targetType: "conversation",
          targetId: c.id,
          meta: { messages: deleted, olderThan: cutoff.toISOString(), days },
        }),
      );
    }
  }
  return total;
}
