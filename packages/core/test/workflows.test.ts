import { randomUUID } from "node:crypto";
import { prisma } from "@teamhub/db";
import { describe, expect, it } from "vitest";
import {
  addStarterWorkflows,
  addTeamMembers,
  cancelWorkflowRequest,
  commentWorkflowRequest,
  createRecordingPublisher,
  createTeam,
  decideWorkflowRequest,
  getWorkflowRequest,
  listWorkflowTemplates,
  myWorkflowRequests,
  myWorkflowTasks,
  saveWorkflowTemplate,
  setRealtimePublisher,
  submitWorkflowRequest,
  validateAnswers,
} from "../src/index";
import { addMember, makeWorkspace } from "./helpers";

async function setup() {
  const { ws, ownerActor } = await makeWorkspace();
  const admin = await addMember(ws.id, ws.slug, "ADMIN");
  const lead = await addMember(ws.id, ws.slug, "TEAM_LEAD");
  const agent = await addMember(ws.id, ws.slug, "AGENT");
  const otherAgent = await addMember(ws.id, ws.slug, "AGENT");
  const team = await createTeam(ownerActor, { kind: "CAMPAIGN", name: `Floor-${randomUUID().slice(0, 4)}` });
  await addTeamMembers(ownerActor, team.id, [lead.user.id], true);
  await addTeamMembers(ownerActor, team.id, [agent.user.id]);
  return { ws, ownerActor, admin, lead, agent, otherAgent };
}

describe("workflow forms", () => {
  it("validates answers against the form", () => {
    const fields = [
      { id: "kind", label: "Kind", type: "select" as const, required: true, options: ["A", "B"] },
      { id: "days", label: "Days", type: "number" as const, required: true },
      { id: "from", label: "From", type: "date" as const, required: false },
      { id: "ok", label: "OK", type: "checkbox" as const, required: false },
    ];
    expect(validateAnswers(fields, { kind: "A", days: "3", extra: "dropped" })).toEqual({
      kind: "A",
      days: 3,
      from: null,
      ok: false,
    });
    expect(() => validateAnswers(fields, { kind: "C", days: 1 })).toThrow(/Choose one/);
    expect(() => validateAnswers(fields, { kind: "A" })).toThrow(/Fill in “Days”/);
    expect(() => validateAnswers(fields, { kind: "A", days: 1, from: "soon" })).toThrow(/must be a date/);
  });

  it("only workspace managers edit templates; starter workflows are added once", async () => {
    const { ownerActor, agent } = await setup();
    await expect(addStarterWorkflows(agent.actor)).rejects.toThrow(/permission/);
    expect(await addStarterWorkflows(ownerActor)).toBe(4);
    expect(await addStarterWorkflows(ownerActor)).toBe(0);
    const forms = await listWorkflowTemplates(agent.actor);
    expect(forms.map((f) => f.name)).toEqual(["Expense claim", "Hiring request", "IT support", "Leave request"]);
    expect(forms.find((f) => f.name === "Leave request")!.steps.map((s) => s.label)).toEqual([
      "Requester's team lead",
      "HR (Admin)",
    ]);
    await expect(
      saveWorkflowTemplate(ownerActor, null, {
        name: "Bad",
        fields: [{ id: "x", label: "X", type: "select", options: ["only"] }],
        steps: [{ kind: "role", role: "ADMIN" }],
      }),
    ).rejects.toThrow(/at least two options/);
  });
});

describe("approvals", () => {
  it("moves through steps in order, notifying the next approvers and the requester", async () => {
    const { ws, ownerActor, admin, lead, agent, otherAgent } = await setup();
    await addStarterWorkflows(ownerActor);
    const leave = (await listWorkflowTemplates(agent.actor)).find((f) => f.name === "Leave request")!;
    const rec = createRecordingPublisher();
    setRealtimePublisher(rec.publisher);

    const req = await submitWorkflowRequest(agent.actor, leave.id, {
      leave_type: "Annual",
      from: "2027-01-04",
      to: "2027-01-06",
      reason: "Family wedding",
    });
    expect(req.ref).toBe("R-1001");
    expect(req.steps.map((s) => s.state)).toEqual(["current", "waiting"]);
    expect(rec.events.some((e) => e.target === `user:${lead.user.id}` && e.event === "notification")).toBe(true);

    // The team lead sees it in "My tasks"; another agent and the admin (next step) do not yet.
    expect((await myWorkflowTasks(lead.actor)).map((r) => r.id)).toEqual([req.id]);
    expect(await myWorkflowTasks(otherAgent.actor)).toEqual([]);
    expect(await myWorkflowTasks(admin.actor)).toEqual([]);
    await expect(getWorkflowRequest(otherAgent.actor, req.id)).rejects.toThrow(/not found/);
    await expect(decideWorkflowRequest(agent.actor, req.id, { decision: "approve" })).rejects.toThrow(/your own request/);
    await expect(decideWorkflowRequest(admin.actor, req.id, { decision: "approve" })).rejects.toThrow(/someone else/);

    const step1 = await decideWorkflowRequest(lead.actor, req.id, { decision: "approve", comment: "Covered" });
    expect(step1.status).toBe("PENDING");
    expect(step1.steps.map((s) => s.state)).toEqual(["done", "current"]);
    expect((await myWorkflowTasks(admin.actor)).map((r) => r.id)).toEqual([req.id]);
    // Owners are above Admin, so they can decide the HR step too.
    expect((await myWorkflowTasks(ownerActor)).map((r) => r.id)).toEqual([req.id]);
    await expect(decideWorkflowRequest(lead.actor, req.id, { decision: "approve" })).rejects.toThrow(/someone else/);

    await expect(decideWorkflowRequest(admin.actor, req.id, { decision: "reject" })).rejects.toThrow(/Say why/);
    await commentWorkflowRequest(admin.actor, req.id, "Checking the leave balance");
    const done = await decideWorkflowRequest(admin.actor, req.id, { decision: "approve" });
    expect(done.status).toBe("APPROVED");
    expect(done.completedAt).toBeTruthy();
    expect(done.actions!.map((a) => a.kind)).toEqual(["SUBMITTED", "APPROVED", "COMMENTED", "APPROVED"]);
    await expect(decideWorkflowRequest(ownerActor, req.id, { decision: "approve" })).rejects.toThrow(/already been decided/);

    const mine = await myWorkflowRequests(agent.actor);
    expect(mine[0]).toMatchObject({ status: "APPROVED", summary: "Annual" });
    expect((await myWorkflowTasks(lead.actor, { done: true })).map((r) => r.id)).toEqual([req.id]);
    expect(
      await prisma.auditLog.count({ where: { workspaceId: ws.id, action: { startsWith: "workflow." } } }),
    ).toBeGreaterThanOrEqual(7);
  });

  it("rejection ends the request; requesters can cancel pending ones", async () => {
    const { ownerActor, admin, agent } = await setup();
    await addStarterWorkflows(ownerActor);
    const it = (await listWorkflowTemplates(agent.actor)).find((f) => f.name === "IT support")!;
    const a = await submitWorkflowRequest(agent.actor, it.id, {
      category: "Headset",
      details: "Left side is silent",
      urgent: true,
    });
    const rejected = await decideWorkflowRequest(admin.actor, a.id, {
      decision: "reject",
      comment: "Use the spare headset at the desk",
    });
    expect(rejected.status).toBe("REJECTED");
    expect(rejected.steps[0]!.state).toBe("rejected");

    const b = await submitWorkflowRequest(agent.actor, it.id, { category: "Dialer", details: "Cannot log in" });
    await expect(cancelWorkflowRequest(admin.actor, b.id)).rejects.toThrow(/not found/);
    expect((await cancelWorkflowRequest(agent.actor, b.id)).status).toBe("CANCELLED");
    expect(await myWorkflowTasks(admin.actor)).toEqual([]);
  });

  it("copies the template, so later edits do not change requests in flight", async () => {
    const { ownerActor, lead, agent } = await setup();
    const t = await saveWorkflowTemplate(ownerActor, null, {
      name: "Shift swap",
      fields: [{ id: "date", label: "Date", type: "date", required: true }],
      steps: [{ kind: "person", userId: lead.user.id }],
    });
    const r = await submitWorkflowRequest(agent.actor, t.id, { date: "2027-02-01" });
    await saveWorkflowTemplate(ownerActor, t.id, {
      name: "Shift swap",
      fields: [{ id: "date", label: "Date", type: "date", required: true }],
      steps: [{ kind: "role", role: "OWNER" }],
      active: false,
    });
    expect((await myWorkflowTasks(lead.actor)).map((x) => x.id)).toEqual([r.id]);
    expect(await listWorkflowTemplates(agent.actor)).toEqual([]);
    await expect(submitWorkflowRequest(agent.actor, t.id, { date: "2027-02-02" })).rejects.toThrow(/not found/);
  });

  it("refuses a request nobody could approve", async () => {
    const { ownerActor, otherAgent } = await setup();
    const t = await saveWorkflowTemplate(ownerActor, null, {
      name: "Team-only",
      fields: [{ id: "note", label: "Note", type: "text", required: true }],
      steps: [{ kind: "team_lead", teamKind: null }],
    });
    // otherAgent is in no team, so there is no team lead to approve.
    await expect(submitWorkflowRequest(otherAgent.actor, t.id, { note: "hi" })).rejects.toThrow(/Nobody can approve/);
  });
});
