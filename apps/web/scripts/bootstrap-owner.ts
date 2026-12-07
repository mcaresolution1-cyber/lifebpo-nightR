/**
 * First-run setup. Creates a workspace and prints a one-time OWNER invite link.
 *
 *   pnpm bootstrap:owner --name "Life BPO" --slug lifebpo --email owner@yourcompany.com
 */
import "./load-env";
import { parseArgs } from "node:util";
import { bootstrapWorkspace, DomainError } from "@teamhub/core";
import { prisma } from "@teamhub/db";

const { values } = parseArgs({
  options: { name: { type: "string" }, slug: { type: "string" }, email: { type: "string" } },
});

async function main() {
  if (!values.name || !values.slug || !values.email) {
    console.error('Usage: pnpm bootstrap:owner --name "Company" --slug company --email owner@company.com');
    process.exit(1);
  }
  const { workspace, token, expiresAt } = await bootstrapWorkspace({
    name: values.name,
    slug: values.slug,
    ownerEmail: values.email,
  });
  const base = process.env.APP_URL ?? process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
  console.log(`\nWorkspace "${workspace.name}" created at /w/${workspace.slug}.`);
  console.log(`Owner invite for ${values.email} (expires ${expiresAt.toISOString()}):\n\n  ${base}/invite/${token}\n`);
  console.log("Open the link to create the owner account. It is shown only once.\n");
}

main()
  .catch((e) => {
    console.error(e instanceof DomainError ? `Error: ${e.message}` : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
