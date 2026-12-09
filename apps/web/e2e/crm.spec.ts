import { expect, type Page, test } from "@playwright/test";
import { sidebar, userPage } from "./helpers";

// Seeded Closer CRM (scripts/seed.ts): owner1 is the Super Admin, agent1-6 are closers, agent7-9 writers.
const PIN = "582047";
type List = { leads: { id: string; status: string; limited: boolean }[] };

async function unlock(page: Page) {
  await page.goto("/w/demo/crm");
  await page.getByLabel("CRM PIN").fill(PIN);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("link", { name: "Overview" }).first()).toBeVisible();
}

async function list(page: Page, view = "all"): Promise<List> {
  const res = await page.request.get(`/api/w/demo/crm/leads?view=${view}`);
  expect(res.status()).toBe(200);
  return (await res.json()) as List;
}

test("people without CRM access get a 404 for CRM pages and API", async ({ browser }) => {
  const hod = await userPage(browser, "hod1@acme.test");
  await expect(sidebar(hod).getByRole("link", { name: "Closer CRM" })).toHaveCount(0);
  expect((await hod.request.get("/api/w/demo/crm/overview")).status()).toBe(404);
  expect((await hod.request.get("/api/w/demo/crm/leads")).status()).toBe(404);
  expect((await hod.request.post("/api/w/demo/crm/leads", { data: {} })).status()).toBe(404);
  expect((await hod.goto("/w/demo/crm"))?.status()).toBe(404);
});

test("the CRM stays locked until the person's own PIN unlocks it on this device", async ({ browser }) => {
  const closer = await userPage(browser, "agent1@acme.test");
  const locked = await closer.request.get("/api/w/demo/crm/leads");
  expect(locked.status()).toBe(403);
  expect(await locked.json()).toMatchObject({ error: "CRM_LOCKED" });

  await closer.goto("/w/demo/crm");
  await closer.getByLabel("CRM PIN").fill("135792");
  await closer.getByRole("button", { name: "Unlock" }).click();
  await expect(closer.getByText(/PIN is not right/)).toBeVisible();
  await closer.getByLabel("CRM PIN").fill(PIN);
  await closer.getByRole("button", { name: "Unlock" }).click();
  await expect(closer.getByRole("link", { name: "Overview" }).first()).toBeVisible();
  expect((await closer.request.get("/api/w/demo/crm/leads")).status()).toBe(200);

  // Locking ends access for this session straight away.
  await closer.getByRole("button", { name: "Lock" }).click();
  await expect(closer.getByLabel("CRM PIN")).toBeVisible();
  expect((await closer.request.get("/api/w/demo/crm/leads")).status()).toBe(403);
});

test("closers see only their own leads and cannot export, assign or decide", async ({ browser }) => {
  const owner = await userPage(browser, "owner1@acme.test");
  await unlock(owner);
  const closer = await userPage(browser, "agent1@acme.test");
  await unlock(closer);

  const mine = new Set((await list(closer)).leads.map((l) => l.id));
  const everyone = (await list(owner)).leads;
  const other = everyone.find((l) => !mine.has(l.id));
  expect(other, "the seed has leads from other closers").toBeTruthy();

  // Another closer's lead: not found, by page and by every API.
  expect((await closer.request.get(`/api/w/demo/crm/leads/${other!.id}`)).status()).toBe(404);
  expect((await closer.request.put(`/api/w/demo/crm/leads/${other!.id}`, { data: { version: 1, form: {} } })).status()).toBe(404);
  expect(
    (
      await closer.request.post(`/api/w/demo/crm/leads/${other!.id}/actions`, { data: { action: "comment", body: "x" } })
    ).status(),
  ).toBe(404);
  expect((await closer.request.get(`/api/w/demo/crm/leads/${other!.id}/pdf`)).status()).toBe(404);
  expect((await closer.request.get(`/api/w/demo/crm/leads/${other!.id}/dnc-link`)).status()).toBe(404);

  // Exports, assignments, outcomes and admin screens are not for closers, even on their own leads.
  const own = (await list(closer)).leads.find((l) => l.status === "AWAITING_REVIEW") ?? (await list(closer)).leads[0]!;
  const csv = await closer.request.post("/api/w/demo/crm/export", { data: { ids: [own.id] } });
  expect(csv.status()).toBeGreaterThanOrEqual(400);
  expect(await csv.text()).not.toContain("CONFIDENTIAL");
  for (const action of [
    { action: "assign", writerId: "00000000-0000-0000-0000-000000000000" },
    { action: "outcome", status: "DEAL_CLOSED" },
    { action: "reopen" },
  ]) {
    const res = await closer.request.post(`/api/w/demo/crm/leads/${own.id}/actions`, { data: action });
    expect(res.status(), action.action).toBe(403);
  }
  expect((await closer.request.get("/api/w/demo/crm/members")).status()).toBe(403);
  expect((await closer.request.patch("/api/w/demo/crm/settings", { data: { idleMinutes: 5 } })).status()).toBe(403);

  // A submitted application is summary-only for its closer: no client details, no reveal.
  if (own.status !== "DRAFT") {
    const detail = (await (await closer.request.get(`/api/w/demo/crm/leads/${own.id}`)).json()) as { form: unknown };
    expect(detail.form).toBeNull();
    const reveal = await closer.request.post(`/api/w/demo/crm/leads/${own.id}/actions`, {
      data: { action: "reveal", field: "ssn" },
    });
    expect(reveal.status()).toBe(403);
  }
});

test("writers work only their assigned leads and cannot create or reassign", async ({ browser }) => {
  const owner = await userPage(browser, "owner1@acme.test");
  await unlock(owner);
  const writer = await userPage(browser, "agent7@acme.test");
  await unlock(writer);

  expect((await writer.request.post("/api/w/demo/crm/leads", { data: {} })).status()).toBe(403);
  const assigned = new Set((await list(writer)).leads.map((l) => l.id));
  const notMine = (await list(owner)).leads.find((l) => !assigned.has(l.id))!;
  expect((await writer.request.get(`/api/w/demo/crm/leads/${notMine.id}`)).status()).toBe(404);
  for (const id of [...assigned].slice(0, 1)) {
    const res = await writer.request.post(`/api/w/demo/crm/leads/${id}/actions`, {
      data: { action: "assign", writerId: "00000000-0000-0000-0000-000000000000" },
    });
    expect(res.status()).toBe(403);
  }
  expect((await writer.request.post("/api/w/demo/crm/members", { data: {} })).status()).toBe(403);
});

test("the Super Admin sees every lead, the leaderboard ranks closers by closed deals", async ({ browser }) => {
  const owner = await userPage(browser, "owner1@acme.test");
  await unlock(owner);
  const closed = await list(owner, "closed");
  expect(closed.leads.length).toBeGreaterThan(0);
  expect(closed.leads.every((l) => l.status === "DEAL_CLOSED")).toBe(true);

  const board = (await (await owner.request.get("/api/w/demo/crm/board?period=month")).json()) as {
    closers: { closed: number; premiumCents: number }[];
  };
  expect(board.closers.length).toBeGreaterThan(0);
  for (let i = 1; i < board.closers.length; i++) {
    const [a, b] = [board.closers[i - 1]!, board.closers[i]!];
    expect(a.closed > b.closed || (a.closed === b.closed && a.premiumCents >= b.premiumCents)).toBe(true);
  }
  await owner.goto("/w/demo/crm/leaderboard");
  await expect(owner.getByText("Leaderboard").first()).toBeVisible();
});

test("an SSN already in the CRM is refused on a new application, in the form and by the API", async ({ browser }) => {
  const owner = await userPage(browser, "owner1@acme.test");
  await unlock(owner);
  const existing = (await list(owner, "closed")).leads[0]!;
  const reveal = await owner.request.post(`/api/w/demo/crm/leads/${existing.id}/actions`, {
    data: { action: "reveal", field: "ssn" },
  });
  const { value: ssn } = (await reveal.json()) as { value: string };
  expect(ssn).toMatch(/^\d{9}$/);

  const closer = await userPage(browser, "agent2@acme.test");
  await unlock(closer);
  const { id } = (await (await closer.request.post("/api/w/demo/crm/leads", { data: {} })).json()) as { id: string };
  const draft = (await (await closer.request.get(`/api/w/demo/crm/leads/${id}`)).json()) as {
    version: number;
    form: unknown;
  };
  const res = await closer.request.put(`/api/w/demo/crm/leads/${id}`, {
    data: { version: draft.version, form: draft.form, secrets: { ssn: `${ssn.slice(0, 3)}-${ssn.slice(3, 5)}-${ssn.slice(5)}` } },
  });
  expect(res.status()).toBe(200);
  const saved = (await res.json()) as { duplicate: { ssn: string | null }; secretOk: { ssn: boolean } };
  expect(saved.duplicate.ssn).toBe(existing.id);
  expect(saved.secretOk.ssn).toBe(false);

  // In the form: the SSN field says so as soon as the field is left.
  await closer.goto(`/w/demo/crm/apply/${id}`);
  const field = closer.getByLabel("SSN", { exact: false }).first();
  await field.fill(ssn);
  await field.blur();
  await expect(closer.getByText(`This SSN is already in the CRM (Lead ${existing.id})`).first()).toBeVisible();
});

test("a phone number already in the CRM is refused on a new application", async ({ browser }) => {
  const owner = await userPage(browser, "owner1@acme.test");
  await unlock(owner);
  const existing = (await list(owner, "closed")).leads[0]!;
  const full = (await (await owner.request.get(`/api/w/demo/crm/leads/${existing.id}`)).json()) as {
    form: { customer: { phone: string } };
  };
  const phone = full.form.customer.phone;
  expect(phone.replace(/\D/g, "")).toHaveLength(10);

  const closer = await userPage(browser, "agent3@acme.test");
  await unlock(closer);
  const { id } = (await (await closer.request.post("/api/w/demo/crm/leads", { data: {} })).json()) as { id: string };
  const draft = (await (await closer.request.get(`/api/w/demo/crm/leads/${id}`)).json()) as {
    version: number;
    form: { customer: { phone: string } };
  };
  draft.form.customer.phone = `+1 ${phone.replace(/\D/g, "")}`;
  const res = await closer.request.put(`/api/w/demo/crm/leads/${id}`, { data: { version: draft.version, form: draft.form } });
  expect(res.status()).toBe(200);
  expect(((await res.json()) as { duplicate: { phone: string | null } }).duplicate.phone).toBe(existing.id);

  await closer.goto(`/w/demo/crm/apply/${id}`);
  const field = closer.getByLabel("Phone number", { exact: false }).first();
  await field.fill(phone);
  await field.blur();
  await expect(closer.getByText(`This phone number is already in the CRM (Lead ${existing.id})`).first()).toBeVisible();
});
