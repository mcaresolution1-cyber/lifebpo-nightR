import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { prisma } from "@teamhub/db";
import { forbidden, invalid, notFound } from "../errors";
import { getStorage } from "../files/storage";
import { type CrmActor } from "./access";
import { decryptBytes, encryptBytes, safeEqual, signValue } from "./crypto";
import { leadAudience, leadRights } from "./leads";
import { realtime } from "../events";

export const DNC_MAX_BYTES = 5 * 1024 * 1024;
export const DNC_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
/** How long a DNC screenshot link works. */
export const DNC_LINK_SECONDS = 60;

/** Checks the file really is the image type it claims (magic bytes), so nothing else is stored as a screenshot. */
export function sniffImage(b: Buffer): (typeof DNC_TYPES)[number] | null {
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

async function editableLead(actor: CrmActor, id: string) {
  const lead = await prisma.lead.findFirst({ where: { id, workspaceId: actor.workspaceId } });
  const rights = lead && leadRights(actor, lead);
  if (!lead || !rights) throw notFound("Lead not found.");
  return { lead, rights };
}

async function readAll(body: Readable, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of body) {
    size += (c as Buffer).length;
    if (size > limit) throw invalid("The screenshot can be at most 5 MB.");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

/** Saves the DNC screenshot, encrypted, in private storage (replacing the previous one). */
export async function uploadDnc(actor: CrmActor, id: string, body: Readable) {
  const storage = getStorage();
  if (!storage) throw invalid("File storage is not set up on this server.");
  const { lead, rights } = await editableLead(actor, id);
  if (!rights.edit) throw forbidden("This application is locked.");
  const bytes = await readAll(body, DNC_MAX_BYTES);
  if (!bytes.length) throw invalid("The file is empty.");
  const type = sniffImage(bytes);
  if (!type) throw invalid("Upload a PNG, JPG or WebP image.");
  const key = `crm/${actor.workspaceId}/${randomUUID()}`;
  await storage.put(key, Readable.from(encryptBytes(bytes)), "application/octet-stream");
  await prisma.$transaction(async (tx) => {
    await tx.lead.update({
      where: { id },
      data: { dncKey: key, dncType: type, dncSize: bytes.length, version: { increment: 1 } },
    });
    await tx.leadEvent.create({ data: { leadId: id, actorId: actor.userId, kind: "dnc_uploaded" } });
  });
  if (lead.dncKey) await storage.delete(lead.dncKey).catch(() => {});
  const fresh = await prisma.lead.findUniqueOrThrow({ where: { id }, select: { version: true } });
  void leadAudience(actor.workspaceId, lead).then((ids) => realtime().toUsers(ids, "crm:lead", { leadId: id }));
  return { version: fresh.version, dnc: { type, size: bytes.length } };
}

/** A link to the screenshot that works for this person only, for one minute. */
export async function dncLink(actor: CrmActor, id: string, now = new Date()) {
  const { lead, rights } = await editableLead(actor, id);
  // Only people who may reveal the client's details see the DNC screenshot.
  if (rights.view !== "full" || !rights.reveal || !lead.dncKey) throw notFound();
  const exp = Math.floor(now.getTime() / 1000) + DNC_LINK_SECONDS;
  const sig = signValue(`${actor.userId}:${id}:${lead.dncKey}:${exp}`);
  return {
    url: `/api/w/${actor.workspaceSlug}/crm/leads/${encodeURIComponent(id)}/dnc?exp=${exp}&sig=${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

/** Serves the screenshot for a signed link (and only while the person may still see the lead). */
export async function readDnc(actor: CrmActor, id: string, exp: string | null, sig: string | null, now = new Date()) {
  const { lead, rights } = await editableLead(actor, id);
  // Only people who may reveal the client's details see the DNC screenshot.
  if (rights.view !== "full" || !rights.reveal || !lead.dncKey) throw notFound();
  const e = Number(exp);
  if (!sig || !Number.isFinite(e) || e < now.getTime() / 1000) throw forbidden("This link has expired.");
  if (!safeEqual(sig, signValue(`${actor.userId}:${id}:${lead.dncKey}:${e}`))) throw forbidden("Invalid link.");
  const storage = getStorage();
  if (!storage) throw notFound();
  const { body } = await storage.get(lead.dncKey);
  const chunks: Buffer[] = [];
  for await (const c of body) chunks.push(c as Buffer);
  return { bytes: decryptBytes(Buffer.concat(chunks)), type: lead.dncType ?? "application/octet-stream" };
}
