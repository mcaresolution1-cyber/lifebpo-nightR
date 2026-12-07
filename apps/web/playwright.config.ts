import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const DATABASE_URL = process.env.E2E_DATABASE_URL ?? "postgresql://teamhub:teamhub@localhost:5432/teamhub_e2e";
const env = {
  DATABASE_URL,
  BETTER_AUTH_SECRET: "e2e-only-secret-0123456789abcdefghijklmnop",
  BETTER_AUTH_URL: `http://localhost:${PORT}`,
  APP_URL: `http://localhost:${PORT}`,
  ALLOWED_EMAIL_DOMAINS: "acme.test",
  NODE_ENV: "production",
};

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "off" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // Fresh database, fake seed data, then the production build.
    command: `pnpm --filter @teamhub/db exec prisma migrate reset --force && NODE_ENV=development pnpm seed && pnpm exec next start -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: { ...env, PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION: "yes" },
  },
});
