import { defineConfig } from "vitest/config";

const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgresql://teamhub:teamhub@localhost:5432/teamhub_test";

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: TEST_DB,
      ALLOWED_EMAIL_DOMAINS: "acme.test,acme-bpo.test",
      CRM_ENCRYPTION_KEY: "4d0c1c3a5b7e9f2a6c8e0b1d3f5a7c9e2b4d6f8a0c2e4a6b8d0f2a4c6e8b0d2f",
    },
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false,
  },
});
