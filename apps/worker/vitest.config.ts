import { defineConfig } from "vitest/config";

const TEST_DB = process.env.WORKER_TEST_DATABASE_URL ?? "postgresql://teamhub:teamhub@localhost:5432/teamhub_worker_test";

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: TEST_DB,
      ALLOWED_EMAIL_DOMAINS: "acme.test",
      REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://localhost:6379/13",
    },
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
