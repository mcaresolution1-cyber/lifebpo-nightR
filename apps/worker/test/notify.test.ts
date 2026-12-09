import {
  createRecordingPublisher,
  createWorkspace,
  deliverMessageNotifications,
  loadActor,
  NOTIFY_QUEUE,
  openDirectConversation,
  sendMessage,
  setNotifyQueue,
  setRealtimePublisher,
} from "@teamhub/core";
import { prisma } from "@teamhub/db";
import { bullConnection, createNotifyQueue, type NotifyJobData, onlineUserIds } from "@teamhub/realtime-bus";
import { Worker } from "bullmq";
import { generateVAPIDKeys } from "web-push";
import { afterAll, describe, expect, it } from "vitest";
import { createWebPushSender } from "../src/notify";

const redisUrl = process.env.REDIS_URL!;

async function twoPeople() {
  const mk = (name: string) =>
    prisma.user.create({ data: { id: crypto.randomUUID(), name, email: `${crypto.randomUUID().slice(0, 8)}@acme.test` } });
  const owner = await mk("Owner Person");
  const agent = await mk("Agent Person");
  const slug = `n-${crypto.randomUUID().slice(0, 8)}`;
  const ws = await createWorkspace(owner.id, { name: "Notify Test", slug }, { bootstrap: true });
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: agent.id, role: "AGENT" } });
  return { owner: await loadActor(owner.id, slug), agent: await loadActor(agent.id, slug) };
}

describe("notification jobs", () => {
  const redis = bullConnection(redisUrl);
  afterAll(() => redis.disconnect());

  it("a sent message goes through the queue and reaches the recipient's devices", async () => {
    const rec = createRecordingPublisher();
    setRealtimePublisher(rec.publisher);
    const producer = createNotifyQueue(redisUrl);
    setNotifyQueue(producer.queue);
    const done = new Promise<NotifyJobData>((resolve) => {
      const worker = new Worker<NotifyJobData>(
        NOTIFY_QUEUE,
        async (job) => {
          await deliverMessageNotifications(job.data.messageId, { isOnline: (ids) => onlineUserIds(redis, ids) });
          resolve(job.data);
        },
        { connection: bullConnection(redisUrl) },
      );
      afterAll(() => worker.close());
    });

    const { owner, agent } = await twoPeople();
    const dm = await openDirectConversation(owner, [agent.userId]);
    const m = await sendMessage(owner, { conversationId: dm.id, clientMsgId: crypto.randomUUID(), body: "Break at 3?" });
    expect((await done).messageId).toBe(m.id);
    const n = rec.events.find((e) => e.event === "notification");
    expect(n?.target).toBe(`user:${agent.userId}`);
    expect(n?.payload).toMatchObject({ kind: "direct", title: "Owner Person", body: "Break at 3?" });
    setNotifyQueue(undefined);
    await producer.close();
  });

  it("reads presence the way the realtime service writes it", async () => {
    const id = crypto.randomUUID();
    expect(await onlineUserIds(redis, [id])).toEqual(new Set());
    await redis.zadd(`presence:conns:${id}`, Date.now() + 60_000, "socket-1");
    expect(await onlineUserIds(redis, [id, "nobody"])).toEqual(new Set([id]));
    await redis.zadd(`presence:conns:${id}`, Date.now() - 1, "socket-1"); // expired
    expect(await onlineUserIds(redis, [id])).toEqual(new Set());
    await redis.del(`presence:conns:${id}`);
  });

  it("Web Push is off without VAPID keys and on with them", () => {
    expect(createWebPushSender({})).toBeNull();
    const keys = generateVAPIDKeys();
    expect(createWebPushSender({ VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey })).toBeTypeOf("function");
  });
});
