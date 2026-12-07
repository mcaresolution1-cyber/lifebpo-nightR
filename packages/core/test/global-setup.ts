import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Resets the test database to the current migrations once per run. */
export default function setup() {
  const dbDir = fileURLToPath(new URL("../../db", import.meta.url));
  execSync("npx prisma migrate reset --force", {
    cwd: dbDir,
    stdio: "pipe",
    env: {
      ...process.env,
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://teamhub:teamhub@localhost:5432/teamhub_test",
      PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION: "yes",
    },
  });
}
