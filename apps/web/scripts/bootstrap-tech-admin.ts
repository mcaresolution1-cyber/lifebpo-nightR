/**
 * Sets up the Tech Administration account and prints a one-time link to choose its password.
 *
 *   pnpm bootstrap:tech-admin --email aaqib@lifebpo.com
 *   docker compose run --rm tools bootstrap-tech-admin --email aaqib@lifebpo.com
 *
 * Run it again to get a new link (for example if the first one expired, or the password is forgotten and no mail
 * server is set up yet). There is only one Tech Administration; --replace moves it to another address.
 */
import "./load-env";
import { parseArgs } from "node:util";
import { DomainError, setUpTechAdmin, TECH_SETUP_HOURS } from "@teamhub/core";
import { prisma } from "@teamhub/db";

const { values } = parseArgs({
  options: { email: { type: "string" }, name: { type: "string" }, replace: { type: "boolean", default: false } },
});

async function main() {
  if (!values.email) {
    console.error('Usage: pnpm bootstrap:tech-admin --email you@company.com [--name "Tech Administration"] [--replace]');
    process.exit(1);
  }
  const { token, expiresAt, created } = await setUpTechAdmin({ email: values.email, name: values.name, replace: values.replace });
  const base = process.env.APP_URL ?? process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
  console.log(`\nTech Administration ${created ? "created" : "account found"}: ${values.email.trim().toLowerCase()}`);
  console.log(`Open this link within ${TECH_SETUP_HOURS} hours to choose its password (expires ${expiresAt.toISOString()}):\n`);
  console.log(`  ${base}/reset-password?token=${token}\n`);
  console.log(`Then sign in at ${base}/login: you land on the Tech Administration panel (${base}/tech).`);
  console.log("The link works once and is shown only now.\n");
}

main()
  .catch((e) => {
    console.error(e instanceof DomainError ? `Error: ${e.message}` : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
