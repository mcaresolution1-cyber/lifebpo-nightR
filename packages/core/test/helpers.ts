import { randomUUID } from "node:crypto";
import { prisma, type Role } from "@teamhub/db";
import { createWorkspace, loadActor, loadTechAdmin } from "../src/index";

export async function makeUser(name = "Test User", domain = "acme.test") {
  const id = randomUUID();
  return prisma.user.create({ data: { id, name, email: `${id.slice(0, 8)}@${domain}` } });
}

export async function makeWorkspace() {
  const owner = await makeUser("Owner");
  const slug = `ws-${randomUUID().slice(0, 8)}`;
  const ws = await createWorkspace(owner.id, { name: "Test Workspace", slug }, { bootstrap: true });
  return { ws, owner, ownerActor: await loadActor(owner.id, slug) };
}

export async function addMember(workspaceId: string, slug: string, role: Role) {
  const user = await makeUser(role);
  await prisma.workspaceMember.create({ data: { workspaceId, userId: user.id, role } });
  return { user, actor: await loadActor(user.id, slug) };
}

/** The Tech Administration account (not a member of any workspace). */
export async function makeTechAdmin() {
  await prisma.user.updateMany({ where: { isTechAdmin: true }, data: { isTechAdmin: false } });
  const id = randomUUID();
  await prisma.user.create({
    data: { id, name: "Tech Administration", email: `tech-${id.slice(0, 8)}@lifebpo.test`, isTechAdmin: true },
  });
  return loadTechAdmin(id);
}
