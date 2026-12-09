import { mkdtemp } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import {
  createChannel,
  createRecordingPublisher,
  createWorkspace,
  FILE_QUEUE,
  loadActor,
  LocalDiskStorage,
  openAttachment,
  sendMessage,
  setFileJobQueue,
  setRealtimePublisher,
  setStorage,
  uploadAttachment,
} from "@teamhub/core";
import { prisma } from "@teamhub/db";
import { bullConnection, createFileJobQueue, type FileJobData } from "@teamhub/realtime-bus";
import { Worker } from "bullmq";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ClamdScanner, type VirusScanner } from "../src/clamd";
import { makeThumbnail, markFailed, processAttachment } from "../src/process";

const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

/** Minimal clamd: parses INSTREAM framing exactly as the real daemon does. */
function fakeClamd(mode: "normal" | "error" = "normal") {
  const received: Buffer[] = [];
  const server = net.createServer((socket) => {
    let buf = Buffer.alloc(0);
    let commandRead = false;
    const data: Buffer[] = [];
    socket.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!commandRead) {
        const end = buf.indexOf(0);
        if (end < 0) return;
        if (buf.subarray(0, end).toString() !== "zINSTREAM") return void socket.end("UNKNOWN COMMAND\0");
        buf = buf.subarray(end + 1);
        commandRead = true;
      }
      while (buf.length >= 4) {
        const len = buf.readUInt32BE(0);
        if (len === 0) {
          const file = Buffer.concat(data);
          received.push(file);
          if (mode === "error") return void socket.end("INSTREAM size limit exceeded. ERROR\0");
          return void socket.end(file.toString().includes("EICAR-STANDARD") ? "stream: Eicar-Signature FOUND\0" : "stream: OK\0");
        }
        if (buf.length < 4 + len) return;
        data.push(buf.subarray(4, 4 + len));
        buf = buf.subarray(4 + len);
      }
    });
  });
  return new Promise<{ port: number; received: Buffer[]; close: () => void }>((resolve) =>
    server.listen(0, () => resolve({ port: (server.address() as net.AddressInfo).port, received, close: () => server.close() })),
  );
}

describe("ClamdScanner", () => {
  it("streams files in INSTREAM chunks and reads the verdict", async () => {
    const clamd = await fakeClamd();
    const scanner = new ClamdScanner("127.0.0.1", clamd.port);
    expect(await scanner.scan(Readable.from([Buffer.from("hello "), Buffer.from("world")]))).toEqual({ clean: true });
    expect(clamd.received[0]!.toString()).toBe("hello world");
    expect(await scanner.scan(Readable.from([Buffer.from(EICAR)]))).toEqual({ clean: false, signature: "Eicar-Signature" });
    clamd.close();
  });

  it("treats errors and unreachable daemons as failures, never as clean", async () => {
    const clamd = await fakeClamd("error");
    await expect(new ClamdScanner("127.0.0.1", clamd.port).scan(Readable.from(["x"]))).rejects.toThrow(/size limit/);
    clamd.close();
    await expect(new ClamdScanner("127.0.0.1", clamd.port, 2000).scan(Readable.from(["x"]))).rejects.toThrow();
  });
});

describe("makeThumbnail", () => {
  it("reads the real format and size and writes a small WebP", async () => {
    const png = await sharp({ create: { width: 1600, height: 900, channels: 3, background: "#0a7" } })
      .png()
      .toBuffer();
    const out = await makeThumbnail(png);
    expect(out).toMatchObject({ mime: "image/png", width: 1600, height: 900 });
    const meta = await sharp(out!.thumb).metadata();
    expect(meta).toMatchObject({ format: "webp", width: 480, height: 270 });
  });

  it("swaps dimensions for rotated photos and ignores non-images", async () => {
    const jpeg = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#fff" } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect(await makeThumbnail(jpeg)).toMatchObject({ mime: "image/jpeg", width: 20, height: 40 });
    expect(await makeThumbnail(Buffer.from("%PDF-1.4 not an image"))).toBeNull();
  });
});

describe("processAttachment", () => {
  let storage: LocalDiskStorage;
  const clean: VirusScanner = { scan: async (s) => (s.resume(), { clean: true }) };
  const infected: VirusScanner = { scan: async (s) => (s.resume(), { clean: false, signature: "Test.Virus" }) };

  beforeAll(async () => {
    storage = new LocalDiskStorage(await mkdtemp(path.join(tmpdir(), "teamhub-worker-")));
    setStorage(storage);
  });
  beforeEach(() => {
    process.env.FILE_SCANNING = "clamav";
    setFileJobQueue({ processAttachment: async () => {} });
    setRealtimePublisher(createRecordingPublisher().publisher);
  });

  async function setup() {
    const owner = await prisma.user.create({
      data: { id: crypto.randomUUID(), name: "Owner", email: `${crypto.randomUUID().slice(0, 8)}@acme.test` },
    });
    const slug = `w-${crypto.randomUUID().slice(0, 8)}`;
    await createWorkspace(owner.id, { name: "Worker Test", slug }, { bootstrap: true });
    const actor = await loadActor(owner.id, slug);
    const ch = await createChannel(actor, { name: "files" });
    const upload = (data: Buffer, name: string, mime: string) =>
      uploadAttachment(actor, { conversationId: ch.id, name, mime, body: Readable.from([data]) });
    return { actor, ch, upload };
  }

  it("scans, sizes and thumbnails images, then they open inline", async () => {
    const { actor, ch, upload } = await setup();
    const png = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#123" } })
      .png()
      .toBuffer();
    const file = await upload(png, "chart.png", "image/png");
    await sendMessage(actor, { conversationId: ch.id, clientMsgId: crypto.randomUUID(), attachmentIds: [file.id] });
    expect(await processAttachment(file.id, { storage, scanner: clean })).toBe("clean");
    const row = await prisma.attachment.findUniqueOrThrow({ where: { id: file.id } });
    expect(row).toMatchObject({ scanStatus: "CLEAN", width: 800, height: 600 });
    expect(row.thumbKey).toBeTruthy();
    expect((await openAttachment(actor, file.id)).inline).toBe(true);
    expect((await openAttachment(actor, file.id, "thumb")).mime).toBe("image/webp");
    // Re-running a finished job does nothing.
    expect(await processAttachment(file.id, { storage, scanner: clean })).toBe("done");
  });

  it("deletes infected files and keeps them blocked", async () => {
    const { actor, upload } = await setup();
    const file = await upload(Buffer.from(EICAR), "invoice.pdf", "application/pdf");
    expect(await processAttachment(file.id, { storage, scanner: infected })).toBe("infected");
    const row = await prisma.attachment.findUniqueOrThrow({ where: { id: file.id } });
    expect(row.scanStatus).toBe("INFECTED");
    await expect(storage.get(row.storageKey)).rejects.toThrow();
    await expect(openAttachment(actor, file.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("never passes a file without a scanner, and marks it FAILED after the last retry", async () => {
    const { upload } = await setup();
    const file = await upload(Buffer.from("data"), "a.txt", "text/plain");
    await expect(processAttachment(file.id, { storage, scanner: null })).rejects.toThrow(/no scanner/);
    await markFailed(file.id);
    expect((await prisma.attachment.findUniqueOrThrow({ where: { id: file.id } })).scanStatus).toBe("FAILED");
  });

  it("still makes thumbnails when scanning is turned off", async () => {
    process.env.FILE_SCANNING = "off";
    const { upload } = await setup();
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#f00" } })
      .gif()
      .toBuffer();
    const file = await upload(gif, "x.gif", "image/gif");
    expect(await processAttachment(file.id, { storage, scanner: null })).toBe("processed");
    expect(await prisma.attachment.findUniqueOrThrow({ where: { id: file.id } })).toMatchObject({
      scanStatus: "SKIPPED",
      width: 10,
    });
  });

  describe("through BullMQ", () => {
    const redisUrl = process.env.REDIS_URL!;
    let worker: Worker<FileJobData>;
    let producer: ReturnType<typeof createFileJobQueue>;
    beforeAll(async () => {
      const flush = bullConnection(redisUrl);
      await flush.flushdb();
      flush.disconnect();
      producer = createFileJobQueue(redisUrl);
      worker = new Worker<FileJobData>(
        FILE_QUEUE,
        (job) => processAttachment(job.data.attachmentId, { storage, scanner: clean }),
        {
          connection: bullConnection(redisUrl),
        },
      );
    });
    afterAll(async () => {
      await worker.close();
      await producer.close();
    });

    it("processes uploads queued by the web app", async () => {
      setFileJobQueue(producer.queue);
      const { upload } = await setup();
      const file = await upload(Buffer.from("report"), "r.txt", "text/plain");
      await expect
        .poll(async () => (await prisma.attachment.findUniqueOrThrow({ where: { id: file.id } })).scanStatus, { timeout: 10_000 })
        .toBe("CLEAN");
    });
  });
});
