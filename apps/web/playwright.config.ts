import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const REALTIME_PORT = 3101;
const REDIS_URL = process.env.E2E_REDIS_URL ?? "redis://localhost:6379/14";
const DATABASE_URL = process.env.E2E_DATABASE_URL ?? "postgresql://teamhub:teamhub@localhost:5432/teamhub_e2e";
const env = {
  DATABASE_URL,
  BETTER_AUTH_SECRET: "e2e-only-secret-0123456789abcdefghijklmnop",
  BETTER_AUTH_URL: `http://localhost:${PORT}`,
  APP_URL: `http://localhost:${PORT}`,
  ALLOWED_EMAIL_DOMAINS: "acme.test",
  NODE_ENV: "production",
  REDIS_URL,
  // Many sign-ins from one IP in a minute; production keeps the default of 10.
  AUTH_SIGNIN_RATE_LIMIT: "500",
  REALTIME_PUBLIC_URL: `http://localhost:${REALTIME_PORT}`,
  // Files on local disk, shared by the app and the worker; no virus scanner in tests (the worker still makes previews).
  STORAGE_DRIVER: "local",
  LOCAL_STORAGE_DIR: path.join(tmpdir(), "teamhub-e2e-files"),
  FILE_SCANNING: "off",
  API_WRITE_RATE_LIMIT: "5000",
  // Test-only key for lead personal data.
  LEAD_ENCRYPTION_KEY: "ZTJlLW9ubHktbGVhZC1rZXktMDEyMzQ1Njc4OWFiY2Q=",
  // The integration tests answer slash commands from a server on this machine.
  INTEGRATIONS_ALLOW_PRIVATE_URLS: "true",
  // Calls run against a LiveKit dev server when one is given (CI starts one); otherwise call buttons are hidden.
  ...(process.env.E2E_LIVEKIT_URL
    ? { LIVEKIT_URL: process.env.E2E_LIVEKIT_URL, LIVEKIT_API_KEY: "devkey", LIVEKIT_API_SECRET: "secret" }
    : {}),
};

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "off" },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // A synthetic camera and microphone, allowed without asking, for call tests.
        launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
      },
    },
  ],
  webServer: [
    {
      // Fresh database, fake seed data, then the production build.
      command: `pnpm --filter @teamhub/db exec prisma migrate reset --force && NODE_ENV=development pnpm seed && pnpm exec next start -p ${PORT}`,
      url: `http://localhost:${PORT}/login`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: { ...env, PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION: "yes" },
    },
    {
      command: "pnpm --filter @teamhub/realtime start",
      url: `http://localhost:${REALTIME_PORT}/healthz`,
      timeout: 60_000,
      reuseExistingServer: false,
      env: { ...env, REALTIME_PORT: String(REALTIME_PORT) },
    },
    {
      command: "pnpm --filter @teamhub/worker start",
      wait: { stdout: /\[worker\] ready/ },
      timeout: 60_000,
      reuseExistingServer: false,
      env,
    },
  ],
});
