import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { LocalDiskStorage, type ObjectStorage, S3Storage } from "../src/index";

async function roundTrip(storage: ObjectStorage) {
  const key = `ws/conv/${crypto.randomUUID()}`;
  await storage.put(key, Readable.from([Buffer.from("hello "), Buffer.from("world")]), "text/plain");
  const { body, size } = await storage.get(key);
  let text = "";
  for await (const chunk of body) text += chunk;
  expect(text).toBe("hello world");
  expect(size).toBe(11);
  await storage.delete(key);
  await expect(storage.get(key)).rejects.toThrow();
  await expect(storage.put("../escape", Readable.from(["x"]), "text/plain")).rejects.toThrow(/Invalid storage key/);
}

describe("LocalDiskStorage", () => {
  it("stores, reads and deletes files, and leaves nothing behind on failure", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "teamhub-store-"));
    const storage = new LocalDiskStorage(dir);
    await roundTrip(storage);
    const failing = new Readable({
      read() {
        this.destroy(new Error("client went away"));
      },
    });
    await expect(storage.put("ws/conv/broken", failing, "text/plain")).rejects.toThrow("client went away");
    expect(await readdir(path.join(dir, "ws", "conv"))).toEqual([]);
  });
});

// Runs against any S3-compatible endpoint: TEST_S3_ENDPOINT=http://localhost:5055 (moto_server or MinIO).
describe.runIf(process.env.TEST_S3_ENDPOINT)("S3Storage", () => {
  it("stores, reads and deletes objects, creating the bucket on first use", async () => {
    await roundTrip(
      new S3Storage({
        bucket: `teamhub-test-${Date.now()}`,
        region: "us-east-1",
        endpoint: process.env.TEST_S3_ENDPOINT,
        accessKeyId: "test",
        secretAccessKey: "testtesttest",
        createBucket: true,
      }),
    );
  });
});
