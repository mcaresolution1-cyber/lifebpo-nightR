import { defineConfig } from "vitest/config";

// Separate database from packages/core so both suites can run in parallel.
const TEST_DB = process.env.REALTIME_TEST_DATABASE_URL ?? "postgresql://teamhub:teamhub@localhost:5432/teamhub_rt_test";

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: TEST_DB,
      ALLOWED_EMAIL_DOMAINS: "acme.test",
      REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://localhost:6379/15",
    },
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 15_000,
  },
});
