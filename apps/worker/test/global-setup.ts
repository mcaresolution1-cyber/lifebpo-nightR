import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export default function setup() {
  execSync("npx prisma migrate reset --force", {
    cwd: fileURLToPath(new URL("../../../packages/db", import.meta.url)),
    stdio: "pipe",
    env: {
      ...process.env,
      DATABASE_URL: process.env.WORKER_TEST_DATABASE_URL ?? "postgresql://teamhub:teamhub@localhost:5432/teamhub_worker_test",
      PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION: "yes",
    },
  });
}
