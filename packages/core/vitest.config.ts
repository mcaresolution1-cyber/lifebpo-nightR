import { defineConfig } from "vitest/config";

const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgresql://teamhub:teamhub@localhost:5432/teamhub_test";

export default defineConfig({
  test: {
    env: { DATABASE_URL: TEST_DB, ALLOWED_EMAIL_DOMAINS: "acme.test,acme-bpo.test" },
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false,
  },
});
