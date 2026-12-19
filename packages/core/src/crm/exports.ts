import { prisma } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "../audit";
import { csvRow } from "../csv";
import { forbidden, invalid, notFound } from "../errors";
import { type CrmActor, crmSettings, productLabel } from "./access";
import { decryptJson } from "./crypto";
import { emptySecrets, leadFormSchema, type LeadSecrets, SECTION_TITLES, secretsSchema } from "./form";
import { leadRights, packetOf } from "./leads";
import { LEAD_STATUS_LABEL, money } from "./types";

const include = {
  closer: { select: { name: true } },
  writer: { select: { name: true } },
  team: { select: { name: true } },
  carrier: { select: { name: true } },
  plan: { select: { name: true, carrier: { select: { name: true } } } },
  backupPlan: { select: { name: true, carrier: { select: { name: true } } } },
} as const;

type ProductRef = { name: string; carrier: { name: string } } | null;
const label = (p: ProductRef, carrier?: { name: string } | null) =>
  p ? productLabel(p.carrier.name, p.name) : (carrier?.name ?? "");

const last4 = (v: string) => (v ? `****${v.slice(-4)}` : "");

function stamp(actorName: string, now: Date, tz: string) {
  const when = now.toLocaleString("en-US", { timeZone: tz, dateStyle: "medium", timeStyle: "short" });
  return `CONFIDENTIAL - exported by ${actorName} on ${when} (${tz})`;
}

/**
 * CSV of selected leads, for Team Leaders (own team) and admins. Full SSN and bank numbers only when a Super Admin
 * explicitly asks; formulas are neutralised; every export is logged.
 */
export async function exportLeadsCsv(
  actor: CrmActor,
  input: unknown,
  now = new Date(),
): Promise<{ filename: string; csv: string }> {
  const p = z
    .object({ ids: z.array(z.string().max(40)).min(1).max(5000), includeSensitive: z.boolean().default(false) })
    .safeParse(input);
  if (!p.success) throw invalid("Select the leads to download.");
  if (p.data.includeSensitive && actor.crm.role !== "SUPER_ADMIN")
    throw forbidden("Only a Super Admin can include full SSNs and bank numbers.");
  const rows = await prisma.lead.findMany({
    where: { workspaceId: actor.workspaceId, id: { in: p.data.ids } },
    include,
    orderBy: { createdAt: "asc" },
  });
  const allowed = rows.filter((l) => leadRights(actor, l)?.download);
  if (allowed.length !== p.data.ids.length) throw forbidden("You cannot download some of the selected leads.");
  const me = await prisma.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { name: true } });
  const s = await crmSettings(actor.workspaceId);
  const full = p.data.includeSensitive;

  const header = [
    "Lead ID",
    "Status",
    "Created",
    "Submitted",
    "Closer",
    "Writing agent",
    "Team",
    "Client name",
    "Phone",
    "Email",
    "Birth state",
    "Address",
    "City",
    "State",
    "ZIP",
    "Smoker",
    "Primary carrier",
    "Backup carrier",
    "Plan type",
    "Face amount",
    "Monthly premium",
    "SSN",
    "Routing number",
    "Account number",
    "Account type",
    "Draft date",
    "Future draft date",
    "Follow-up",
  ];
  const lines = [csvRow([stamp(me.name, now, s.timeZone)]), csvRow(header)];
  for (const l of allowed) {
    const f = leadFormSchema.parse(l.details ?? {});
    const sec: LeadSecrets = l.secrets ? secretsSchema.parse(decryptJson(l.secrets)) : emptySecrets();
    lines.push(
      csvRow([
        l.id,
        LEAD_STATUS_LABEL[l.status],
        l.createdAt.toISOString(),
        l.submittedAt?.toISOString() ?? "",
        l.closer.name,
        l.writer?.name ?? "",
        l.team?.name ?? "",
        l.clientName,
        f.customer.phone,
        f.customer.email,
        f.customer.birthState,
        f.customer.address,
        f.customer.city,
        f.customer.state,
        f.customer.zip,
        f.customer.smoker,
        label(l.plan, l.carrier),
        label(l.backupPlan),
        f.plan.planType,
        l.faceAmountCents != null ? (l.faceAmountCents / 100).toFixed(2) : "",
        l.monthlyPremiumCents != null ? (l.monthlyPremiumCents / 100).toFixed(2) : "",
        full ? sec.ssn : last4(sec.ssn),
        full ? sec.routing : last4(sec.routing),
        full ? sec.account : last4(sec.account),
        f.banking.accountType,
        f.banking.draftDate,
        f.banking.futureDraftDate,
        l.followUpAt?.toISOString() ?? "",
      ]),
    );
  }
  await prisma.$transaction(async (tx) => {
    await tx.leadEvent.createMany({
      data: allowed.map((l) => ({ leadId: l.id, actorId: actor.userId, kind: "downloaded", meta: { format: "csv", full } })),
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.export_csv",
      targetType: "lead",
      ip: actor.ip,
      meta: { count: allowed.length, includeSensitive: full },
    });
  });
  return { filename: `leads-${now.toISOString().slice(0, 10)}.csv`, csv: `﻿${lines.join("\r\n")}\r\n` };
}

/** One lead as a PDF, stamped with who downloaded it and when on every page. SSN and bank numbers are masked. */
export async function exportLeadPdf(actor: CrmActor, id: string, now = new Date()): Promise<{ filename: string; pdf: Buffer }> {
  const l = await prisma.lead.findFirst({ where: { id, workspaceId: actor.workspaceId }, include });
  const rights = l && leadRights(actor, l);
  if (!l || !rights) throw notFound("Lead not found.");
  if (!rights.download) throw forbidden();
  const me = await prisma.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { name: true } });
  const s = await crmSettings(actor.workspaceId);
  const f = leadFormSchema.parse(l.details ?? {});
  const sec: LeadSecrets = l.secrets ? secretsSchema.parse(decryptJson(l.secrets)) : emptySecrets();
  const packet = await packetOf(l.planId, sec, true);

  const doc: [string, [string, string][]][] = [
    [
      "Application",
      [
        ["Lead ID", l.id],
        ["Status", LEAD_STATUS_LABEL[l.status]],
        ["Closer", l.closer.name],
        ["Writing agent", l.writer?.name ?? "Unassigned"],
        ["Team", l.team?.name ?? ""],
        ["Submitted", l.submittedAt ? l.submittedAt.toLocaleString("en-US", { timeZone: s.timeZone }) : "Not submitted"],
      ],
    ],
    [`1. ${SECTION_TITLES[0]}`, [["DNC screenshot", l.dncKey ? "On file (view in the CRM)" : "Missing"]]],
    [
      `2. ${SECTION_TITLES[1]}`,
      [
        ["Full legal name", f.customer.fullName],
        ["Phone", f.customer.phone],
        ["Email", f.customer.email],
        ["Date of birth", sec.dob],
        ["SSN", last4(sec.ssn)],
        ["Birth state", f.customer.birthState],
        ["Address", f.customer.address],
        ["City / State / ZIP", [f.customer.city, f.customer.state, f.customer.zip].filter(Boolean).join(", ")],
        ["Height / Weight", [f.customer.height, f.customer.weight].filter(Boolean).join(" / ")],
        ["Smoker", f.customer.smoker === "YES" ? "Yes" : f.customer.smoker === "NO" ? "No" : ""],
      ],
    ],
    [
      `3. ${SECTION_TITLES[2]}`,
      [
        ["Physician", f.doctor.name],
        ["Doctor's phone", f.doctor.phone],
        ["Clinic / practice", f.doctor.clinic],
        ["Clinic address", f.doctor.clinicAddress],
      ],
    ],
    [`4. ${SECTION_TITLES[3]}`, [["Conditions and medications", sec.medical]]],
    [
      `5. ${SECTION_TITLES[4]}`,
      f.beneficiaries.flatMap((b, i): [string, string][] => [
        [`${i ? "Secondary" : "Primary"} beneficiary`, b.fullName],
        ["Relationship", b.relationship],
        ["Date of birth", sec.beneficiaryDobs[i] ?? ""],
        ["Phone", b.phone],
        ["Address", b.address],
      ]),
    ],
    [
      `6. ${SECTION_TITLES[5]}`,
      [
        ["Primary carrier", label(l.plan, l.carrier)],
        ["Backup carrier", label(l.backupPlan) || "No backup carrier"],
        ["Plan type", f.plan.planType],
        ["Face amount", money(l.faceAmountCents)],
        ["Monthly premium", money(l.monthlyPremiumCents)],
      ],
    ],
    ...(packet.length
      ? [
          [
            "Carrier application questions",
            packet.map((q): [string, string] => [q.removed ? `${q.label} (question since removed)` : q.label, q.answer ?? ""]),
          ] as [string, [string, string][]],
        ]
      : []),
    [
      `7. ${SECTION_TITLES[6]}`,
      [
        ["Bank name", f.banking.bankName],
        ["Account title", f.banking.accountTitle],
        ["Bank address", f.banking.bankAddress],
        ["Routing number", last4(sec.routing)],
        ["Account number", last4(sec.account)],
        [
          "Account type",
          f.banking.accountType === "CHECKING" ? "Checking" : f.banking.accountType === "SAVINGS" ? "Savings" : "",
        ],
        ["Draft date", f.banking.draftDate],
        ["Future draft date", f.banking.futureDraftDate],
      ],
    ],
    [`8. ${SECTION_TITLES[7]}`, [["Comments", f.comments]]],
  ];
  const pdf = renderPdf(`Closer CRM Application - ${l.id}`, doc, stamp(me.name, now, s.timeZone));
  await prisma.$transaction(async (tx) => {
    await tx.leadEvent.create({ data: { leadId: id, actorId: actor.userId, kind: "downloaded", meta: { format: "pdf" } } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.export_pdf",
      targetType: "lead",
      targetId: id,
      ip: actor.ip,
    });
  });
  return { filename: `${l.id}.pdf`, pdf };
}

// ── a small PDF writer: text only, Helvetica, A4/Letter pages, with a diagonal watermark ──

/** PDF strings use WinAnsi; anything outside Latin-1 becomes "?". */
function pdfText(s: string): string {
  return s
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function wrap(text: string, max: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      if (!word) continue;
      if ((line ? line.length + 1 : 0) + word.length > max) {
        if (line) out.push(line);
        line = word.length > max ? word.slice(0, max) : word;
      } else line = line ? `${line} ${word}` : word;
    }
    out.push(line);
  }
  return out;
}

export function renderPdf(title: string, sections: [string, [string, string][]][], watermark: string): Buffer {
  const W = 612;
  const H = 792;
  const pages: string[][] = [[]];
  let y = H - 60;
  const page = () => pages[pages.length - 1]!;
  const newPage = () => {
    pages.push([]);
    y = H - 60;
  };
  const text = (x: number, size: number, font: "F1" | "F2", s: string) =>
    page().push(`BT /${font} ${size} Tf ${x} ${y} Td (${pdfText(s)}) Tj ET`);
  const need = (h: number) => {
    if (y - h < 60) newPage();
  };

  text(50, 16, "F2", title);
  y -= 26;
  for (const [heading, rows] of sections) {
    need(40);
    page().push(`0.13 0.55 0.33 rg 50 ${y - 4} 512 18 re f 0 0 0 rg`);
    text(56, 11, "F2", heading);
    page().push("0 0 0 rg");
    y -= 24;
    for (const [label, value] of rows) {
      const lines = wrap(value || "-", 62);
      need(14 * lines.length + 4);
      text(56, 9, "F2", label);
      for (const ln of lines) {
        text(220, 9, "F1", ln);
        y -= 13;
      }
      y -= 3;
    }
    y -= 8;
  }

  const objs: string[] = [];
  const add = (s: string) => objs.push(s) - 1 + 1; // object number (1-based)
  const catalog = add("<< /Type /Catalog /Pages 2 0 R >>");
  void catalog;
  const pagesObj = add(""); // filled below
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const gs = add("<< /Type /ExtGState /ca 0.12 >>");
  const kids: number[] = [];
  pages.forEach((ops, i) => {
    const mark = [
      "q /GS1 gs 0.5 0.5 0.5 rg",
      `BT /F2 22 Tf 0.7071 0.7071 -0.7071 0.7071 110 160 Tm (${pdfText(watermark.slice(0, 60))}) Tj ET Q`,
    ];
    const foot = `BT /F1 8 Tf 50 30 Td (${pdfText(`${watermark} - page ${i + 1} of ${pages.length}`)}) Tj ET`;
    const stream = [...ops, ...mark, foot].join("\n");
    const content = add(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
    kids.push(
      add(
        `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${content} 0 R /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> /ExtGState << /GS1 ${gs} 0 R >> >> >>`,
      ),
    );
  });
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;

  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
