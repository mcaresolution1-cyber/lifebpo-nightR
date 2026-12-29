import { expect, type Page, test } from "@playwright/test";
import { PASSWORD, sidebar, userPage } from "./helpers";

// Seeded Closer CRM (scripts/seed.ts): owner1 is the Super Admin, agent1-6 are closers, agent7-9 writers.
const PIN = "582047";
type List = { leads: { id: string; status: string; limited: boolean; writer: { id: string } | null }[] };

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

test("everyone sees the CRM in the menu; without their own key no CRM data is reachable", async ({ browser }) => {
  const hod = await userPage(browser, "hod1@acme.test");
  await expect(sidebar(hod).getByRole("link", { name: "Closer CRM" })).toBeVisible();
  expect((await hod.request.get("/api/w/demo/crm/overview")).status()).toBe(404);
  expect((await hod.request.get("/api/w/demo/crm/leads")).status()).toBe(404);
  expect((await hod.request.post("/api/w/demo/crm/leads", { data: {} })).status()).toBe(404);
  const res = await hod.goto("/w/demo/crm");
  expect(res?.status()).toBe(200);
  await expect(hod.getByTestId("crm-no-key")).toBeVisible();
  // A made-up key gets a clear answer, and still nothing opens.
  await hod.getByLabel("Private access key").fill("ABCD-EFGH-JKLM");
  await hod.getByLabel("New PIN (6 digits)").fill("735190");
  await hod.getByLabel("Repeat the PIN").fill("735190");
  await hod.getByRole("button", { name: "Open the CRM" }).click();
  await expect(hod.locator('p[role="alert"]')).toContainText("No access key has been assigned to you yet");

  // Guests (outside the company) do not see it.
  const guest = await userPage(browser, "guest1@acme.test");
  await expect(sidebar(guest).getByRole("link", { name: "Closer CRM" })).toHaveCount(0);
  expect((await guest.goto("/w/demo/crm"))?.status()).toBe(404);
});

test("when an admin assigns a key, the person's open CRM page switches to key entry and the key opens it", async ({
  browser,
}) => {
  const hod = await userPage(browser, "hod2@acme.test");
  await hod.goto("/w/demo/crm");
  await expect(hod.getByTestId("crm-no-key")).toBeVisible();
  const me = (await (await hod.request.get("/api/auth/get-session")).json()) as { user: { id: string } };

  const owner = await userPage(browser, "owner1@acme.test");
  await unlock(owner);
  const grant = await owner.request.post("/api/w/demo/crm/members", { data: { userId: me.user.id, role: "WRITER" } });
  expect(grant.status()).toBe(200);
  const { code } = (await grant.json()) as { code: string };

  // No reload by the person: the page notices the new key on its own.
  await expect(hod.getByTestId("crm-key-ready")).toBeVisible();
  await hod.getByLabel("Private access key").fill(code);
  await hod.getByLabel("New PIN (6 digits)").fill("735190");
  await hod.getByLabel("Repeat the PIN").fill("735190");
  await hod.getByRole("button", { name: "Open the CRM" }).click();
  await expect(hod.getByRole("link", { name: "Overview" }).first()).toBeVisible();
  expect((await hod.request.get("/api/w/demo/crm/overview")).status()).toBe(200);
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

test("every writer sees all closed deals read-only, with sensitive details hidden", async ({ browser }) => {
  const owner = await userPage(browser, "owner1@acme.test");
  await unlock(owner);
  const writer = await userPage(browser, "agent8@acme.test");
  await unlock(writer);

  const all = (await list(owner, "closed")).leads.map((l) => l.id).sort();
  expect(all.length).toBeGreaterThan(0);
  const leads = (await list(writer, "closed")).leads;
  const seen = leads.map((l) => l.id);
  expect([...seen].sort()).toEqual(all);
  // A closed deal written by someone else (their own assigned deals keep the assigned writer's rights).
  const me = ((await (await writer.request.get("/api/auth/get-session")).json()) as { user: { id: string } }).user.id;
  const id = leads.find((l) => l.writer?.id !== me)!.id;
  const reveal = await writer.request.post(`/api/w/demo/crm/leads/${id}/actions`, { data: { action: "reveal", field: "ssn" } });
  expect(reveal.status()).toBe(403);
  expect((await writer.request.get(`/api/w/demo/crm/leads/${id}/dnc-link`)).status()).toBe(404);
  expect((await writer.request.get(`/api/w/demo/crm/leads/${id}/pdf`)).status()).toBe(403);

  await writer.goto("/w/demo/crm/closed");
  await writer.getByRole("button", { name: id }).first().click();
  await expect(writer.getByText("On file (hidden)")).toBeVisible();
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

// ── QA 10 Dec: the unlock screen must never fail silently, and nobody may be shut out for good ──

/** The gate's own message (Next.js adds an empty route announcer with the same role). */
const gateAlert = (page: Page) => page.locator('p[role="alert"]');

type Audit = { action: string; actorName: string | null; targetType: string | null; meta: Record<string, unknown> }[];
async function audit(page: Page, action: string): Promise<Audit> {
  const { events } = (await (await page.request.get(`/api/w/demo/admin/audit?action=${action}&limit=50`)).json()) as {
    events: Audit;
  };
  // The filter matches by prefix; keep the exact action.
  return events.filter((e) => e.action === action);
}

test("unlock: a browser-filled password, a wrong PIN and the right PIN all give visible, audited results (click and Enter)", async ({
  browser,
}) => {
  const owner = await userPage(browser, "owner1@acme.test");
  await owner.goto("/w/demo/crm");
  const field = owner.getByLabel("CRM PIN");
  // The field tells password managers not to fill it in.
  await expect(field).toHaveAttribute("autocomplete", "new-password");
  // What a password manager did on 10 Dec: wrote the saved sign-in password into the PIN field, unseen by the page.
  await field.evaluate((el) => ((el as HTMLInputElement).value = "Demo-Password-123"));
  const sent = owner.waitForRequest((r) => r.url().endsWith("/crm/unlock") && r.method() === "POST");
  await owner.getByRole("button", { name: "Unlock" }).click();
  await sent;
  await expect(gateAlert(owner)).toContainText("exactly 6 digits");
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();

  const before = (await audit(owner, "crm.pin_failed")).length;
  // Wrong PIN with the Enter key: shown, audited, and the form is ready for another try.
  await field.fill("135792");
  await field.press("Enter");
  await expect(gateAlert(owner)).toContainText(/That PIN is not right\. \d tries? left/);
  await expect(field).toHaveValue("");
  await expect(owner.getByRole("button", { name: "Unlock" })).toBeEnabled();
  const failed = await audit(owner, "crm.pin_failed");
  expect(failed.length).toBe(before + 1);
  expect(failed[0]).toMatchObject({ targetType: "crm_member", meta: { attempts: expect.any(Number) } });

  // Right PIN with Enter: unlocks, logged like the working entries of 9 Dec.
  await field.fill(PIN);
  await field.press("Enter");
  await expect(owner.getByRole("link", { name: "Overview" }).first()).toBeVisible();
  const [unlocked] = await audit(owner, "crm.unlocked");
  expect(unlocked).toMatchObject({ action: "crm.unlocked", targetType: "crm_member", meta: {} });
});

test("Admin console → Closer CRM opens Team and Access after the PIN", async ({ browser }) => {
  const owner = await userPage(browser, "owner1@acme.test");
  await owner.request.post("/api/w/demo/crm/lock", { data: {} });
  await owner.goto("/w/demo/admin/crm");
  await owner.getByRole("link", { name: "Open Team and Access" }).click();
  await expect(owner).toHaveURL(/\/w\/demo\/crm\/team$/);
  await expect(owner.getByText("Enter your CRM PIN to open Team and Access.")).toBeVisible();
  await owner.getByLabel("CRM PIN").fill(PIN);
  await owner.getByRole("button", { name: "Unlock" }).click();
  await expect(owner).toHaveURL(/\/w\/demo\/crm\/team$/);
  await expect(owner.getByRole("heading", { name: "Team and Access" })).toBeVisible();
});

test("forgotten or locked PIN: the person confirms with their account password and sets a new PIN themselves", async ({
  browser,
}) => {
  const closer = await userPage(browser, "agent6@acme.test");
  await closer.goto("/w/demo/crm");
  for (let i = 0; i < 4; i++) {
    await closer.getByLabel("CRM PIN").fill("135792");
    await closer.getByRole("button", { name: "Unlock" }).click();
    await expect(gateAlert(closer)).toContainText(`${4 - i} ${4 - i === 1 ? "try" : "tries"} left`);
  }
  await closer.getByLabel("CRM PIN").fill("135792");
  await closer.getByRole("button", { name: "Unlock" }).click();
  await expect(gateAlert(closer)).toContainText("Too many wrong attempts. Your CRM PIN is locked");
  await closer.reload();
  await expect(gateAlert(closer)).toContainText("Your CRM PIN is locked");

  await closer.getByRole("button", { name: "Reset my PIN" }).click();
  await closer.getByLabel("Account password").fill("not-my-password");
  await closer.getByLabel("New CRM PIN (6 digits)").fill(PIN);
  await closer.getByLabel("Repeat the new PIN").fill(PIN);
  await closer.getByRole("button", { name: "Set new PIN" }).click();
  await expect(gateAlert(closer)).toContainText("That account password is not right.");

  await closer.getByLabel("Account password").fill(PASSWORD);
  await closer.getByLabel("New CRM PIN (6 digits)").fill(PIN);
  await closer.getByLabel("Repeat the new PIN").fill(PIN);
  await closer.getByRole("button", { name: "Set new PIN" }).click();
  await expect(closer.getByRole("link", { name: "Overview" }).first()).toBeVisible();

  const owner = await userPage(browser, "owner1@acme.test");
  const [reset] = await audit(owner, "crm.pin_reset");
  expect(reset).toMatchObject({ action: "crm.pin_reset", meta: { reauth: "password", wasLocked: true } });
  expect((await audit(owner, "crm.pin_reset_failed")).length).toBeGreaterThan(0);
});

test("closers pick a primary and an optional backup carrier; both save and appear in the detail and the export", async ({
  browser,
}) => {
  const LEGACY = [
    "Citizens/CICA Life Standard (Level)",
    "Citizens/CICA Life Guaranteed Issue (Graded)",
    "GTL Graded Benefit (Graded)",
    "Transamerica FE Express Solution (Level)",
    "Transamerica Graded Express Solution (Graded)",
    "American-Amicable: Senior Choice Immediate Death Benefit Plan (Level)",
    "American-Amicable: Senior Choice Graded Death Benefit Plan (Graded)",
    "American-Amicable: Senior Choice Return of Premium Benefit Plan (ROP)",
    "Mutual of Omaha: Living Promise Level Benefit Plan (Level)",
    "Mutual of Omaha: Living Promise Graded Benefit Plan (Graded)",
  ];
  const closer = await userPage(browser, "agent3@acme.test");
  await unlock(closer);
  const { id } = (await (await closer.request.post("/api/w/demo/crm/leads", { data: {} })).json()) as { id: string };
  await closer.goto(`/w/demo/crm/apply/${id}`);

  const primary = closer.getByLabel("Primary carrier");
  const backup = closer.getByLabel("Backup carrier");
  await expect(primary.locator("option")).toHaveText(["Choose a primary carrier…", ...LEGACY]);
  await expect(backup.locator("option")).toHaveText(["No backup carrier", ...LEGACY]);
  await expect(backup).toHaveValue("");
  await expect(closer.getByTestId("carrier-note")).toHaveText(
    "The primary carrier opens its complete application packet. The backup carrier is recorded as an option only and does not create another form.",
  );

  await primary.selectOption({ label: LEGACY[3]! });
  const fields = await closer.locator("[data-field]").count();
  await backup.selectOption({ label: LEGACY[8]! });
  // The backup is recorded only: no new fields open.
  await expect(closer.locator("[data-field]")).toHaveCount(fields);
  // The primary cannot also be the backup.
  await expect(backup.locator("option", { hasText: LEGACY[3]! })).toBeDisabled();

  // Autosaved; the admin sees both in the lead detail and the CSV export.
  const owner = await userPage(browser, "owner1@acme.test");
  await unlock(owner);
  await expect
    .poll(async () => {
      const d = (await (await owner.request.get(`/api/w/demo/crm/leads/${id}`)).json()) as {
        carrier: string | null;
        backupCarrier: string | null;
      };
      return [d.carrier, d.backupCarrier];
    })
    .toEqual([LEGACY[3], LEGACY[8]]);
  const csv = await (await owner.request.post("/api/w/demo/crm/export", { data: { ids: [id] } })).text();
  expect(csv).toContain('"Primary carrier","Backup carrier"');
  expect(csv).toContain(`"${LEGACY[3]}","${LEGACY[8]}"`);
  await owner.goto(`/w/demo/crm/applications?lead=${id}`);
  const drawer = owner.getByRole("dialog");
  await expect(drawer.getByText("Backup carrier", { exact: true }).first()).toBeVisible();
  await expect(drawer.getByText(LEGACY[8]!).first()).toBeVisible();

  // Back to no backup: saves as none.
  await backup.selectOption("");
  await expect
    .poll(
      async () =>
        ((await (await owner.request.get(`/api/w/demo/crm/leads/${id}`)).json()) as { backupCarrier: null }).backupCarrier,
    )
    .toBeNull();
});

test("a CRM admin builds a carrier's questions in Settings; the closer answers them when it is the primary carrier", async ({
  browser,
}) => {
  const GTL = "GTL Graded Benefit (Graded)";
  const owner = await userPage(browser, "owner1@acme.test");
  await unlock(owner);
  await owner.goto("/w/demo/crm/settings");
  const row = owner.getByTestId("carrier-GTL").locator("li").filter({ hasText: GTL });
  await row.getByRole("button", { name: /Questions \(0\)/ }).click();
  const editor = owner.getByTestId("question-editor");
  await editor.getByRole("button", { name: "Add question" }).click();
  await editor.getByLabel("Question", { exact: true }).fill("Have you been hospitalized in the past 2 years?");
  await editor.getByRole("button", { name: "Add question" }).click();
  await expect(editor.getByTestId("question-row")).toHaveCount(1);
  await editor.getByRole("button", { name: "Add question" }).click();
  await editor.getByLabel("Question", { exact: true }).fill("Which tobacco products?");
  await editor.getByLabel("Answer type").selectOption("CHOICE");
  await editor.getByLabel("Options (one per line)").fill("None\nCigarettes\nCigars");
  await editor.getByLabel("Required before submitting").uncheck();
  await editor.getByRole("button", { name: "Add question" }).click();
  await expect(editor.getByTestId("question-row")).toHaveCount(2);
  await expect(row.getByRole("button", { name: /Questions \(2\)/ })).toBeVisible();
  // Reorder: the tobacco question first.
  await editor.getByRole("button", { name: "Move question 2 up" }).click();
  await expect(editor.getByTestId("question-row").first()).toContainText("Which tobacco products?");

  // A closer picks GTL as the primary: its questions open. As the backup it opens nothing.
  const closer = await userPage(browser, "agent5@acme.test");
  await unlock(closer);
  const { id } = (await (await closer.request.post("/api/w/demo/crm/leads", { data: {} })).json()) as { id: string };
  await closer.goto(`/w/demo/crm/apply/${id}`);
  await closer.getByLabel("Backup carrier").selectOption({ label: GTL });
  await expect(closer.getByTestId("carrier-questions")).toHaveCount(0);
  await closer.getByLabel("Backup carrier").selectOption("");
  await closer.getByLabel("Primary carrier").selectOption({ label: GTL });
  const packet = closer.getByTestId("carrier-questions");
  await expect(packet.locator("label").first()).toHaveText("Which tobacco products?");
  await packet.getByLabel("Which tobacco products?").selectOption("Cigars");
  await packet.getByLabel("Have you been hospitalized in the past 2 years?").selectOption("NO");

  // Saved (encrypted) and shown to the admin reviewing the lead.
  await expect
    .poll(async () => {
      const d = (await (await owner.request.get(`/api/w/demo/crm/leads/${id}`)).json()) as {
        packet: { label: string; answer: string | null }[] | null;
      };
      return d.packet?.map((q) => `${q.label}=${q.answer}`);
    })
    .toEqual(["Which tobacco products?=Cigars", "Have you been hospitalized in the past 2 years?=No"]);
  await owner.goto(`/w/demo/crm/applications?lead=${id}`);
  await expect(owner.getByRole("dialog").getByText("Have you been hospitalized in the past 2 years?")).toBeVisible();

  // Removing a question in Settings.
  await owner.goto("/w/demo/crm/settings");
  await row.getByRole("button", { name: /Questions \(2\)/ }).click();
  await editor.getByRole("button", { name: "Remove question 1" }).click();
  await owner.getByRole("button", { name: "Remove question", exact: true }).click();
  await expect(editor.getByTestId("question-row")).toHaveCount(1);
  await editor.getByRole("button", { name: "Remove question 1" }).click();
  await owner.getByRole("button", { name: "Remove question", exact: true }).click();
  await expect(editor.getByText("No questions yet.")).toBeVisible();
});

test("CRM admins rename carriers; a carrier used on applications cannot be removed", async ({ browser }) => {
  const owner = await userPage(browser, "owner1@acme.test");
  await unlock(owner);
  await owner.goto("/w/demo/crm/settings");
  const name = "Transamerica FE Express Solution (Level)";
  // Seeded applications use these products: removing one is refused with a clear reason.
  const used = (await (await owner.request.get("/api/w/demo/crm/leads?view=all")).json()) as {
    leads: { carrier: string | null }[];
  };
  // Any product used on an application that the page lists with its own Remove button.
  const labels = [...new Set(used.leads.map((l) => l.carrier).filter((c): c is string => !!c))];
  await expect(owner.getByRole("button", { name: /^Remove / }).first()).toBeVisible();
  let inUse = "";
  for (const label of labels)
    if ((await owner.getByRole("button", { name: `Remove ${label}`, exact: true }).count()) > 0) {
      inUse = label;
      break;
    }
  expect(inUse, "a product in use is listed").not.toBe("");
  await owner
    .getByRole("button", { name: `Remove ${inUse}`, exact: true })
    .first()
    .click();
  await owner.getByRole("button", { name: "Remove product" }).click();
  await expect(owner.getByText(/cannot be removed\. Switch it off instead/).first()).toBeVisible();
  await owner.keyboard.press("Escape"); // close the refused dialog if it stays open
  await expect(owner.getByRole("button", { name: "Remove product" })).toHaveCount(0);

  await owner.getByRole("button", { name: `Rename ${name}`, exact: true }).click();
  await owner.getByLabel("New name").fill("Transamerica FE Express Solution (Level) 2027");
  await owner.getByRole("button", { name: "Save", exact: true }).click();
  await expect(owner.getByText("Transamerica FE Express Solution (Level) 2027")).toBeVisible();
  // Put it back for the other tests.
  await owner.getByRole("button", { name: "Rename Transamerica FE Express Solution (Level) 2027", exact: true }).click();
  await owner.getByLabel("New name").fill(name);
  await owner.getByRole("button", { name: "Save", exact: true }).click();
  await expect(owner.getByText(name, { exact: true })).toBeVisible();
});

test("a closer picks the writing agent as they submit, from every writing agent, the agencies' included", async ({ browser }) => {
  const closer = await userPage(browser, "agent4@acme.test");
  await unlock(closer);
  const { id } = (await (await closer.request.post("/api/w/demo/crm/leads", { data: {} })).json()) as { id: string };
  await closer.goto(`/w/demo/crm/apply/${id}`);
  const picker = closer.getByLabel("Assign to writing agent");
  await expect(picker.locator("optgroup")).toHaveCount(2);
  // The seeded writers (agent7-9), and anyone given the role by earlier tests.
  await expect(picker.locator('optgroup[label="Our writing agents"] option').first()).toBeVisible({ visible: false });
  expect(await picker.locator('optgroup[label="Our writing agents"] option').count()).toBeGreaterThanOrEqual(3);
  await expect(picker.locator('optgroup[label="TruePromise&Legacy"] option')).toHaveText([
    "Daniel Reyes (TruePromise&Legacy)",
    "Maya Okafor (TruePromise&Legacy)",
    "Priya Nair (TruePromise&Legacy)",
  ]);
  // Closers get the writing agents only.
  const people = (await (await closer.request.get("/api/w/demo/crm/people")).json()) as {
    writers: { userId: string }[];
    closers: unknown[];
  };
  expect(people.writers.length).toBeGreaterThanOrEqual(6);
  expect(people.closers).toEqual([]);
});

test("writing agents see every submitted application on the leaderboard: lead, closer, date and status only", async ({
  browser,
}) => {
  const writer = await userPage(browser, "agent7@acme.test");
  await unlock(writer);
  await writer.goto("/w/demo/crm/leaderboard");
  await writer.getByRole("radio", { name: "Month", exact: true }).click();
  const table = writer.getByTestId("crm-submissions");
  await expect(table.getByRole("heading", { name: /Submitted applications/ })).toBeVisible();
  await expect(table.getByRole("columnheader")).toHaveText(["Lead", "Closer", "Writing agent", "Submitted", "Status"]);
  await expect(table.locator("tbody tr").first()).toContainText(/FE-\d{8}-/);
  const board = (await (await writer.request.get("/api/w/demo/crm/board?period=month")).json()) as {
    submissions: Record<string, unknown>[];
  };
  expect(board.submissions.length).toBeGreaterThan(0);
  expect(Object.keys(board.submissions[0]!).sort()).toEqual(
    ["agency", "clientName", "closer", "id", "status", "submittedAt", "writer"].sort(),
  );
  // Closers see the rankings, not the list.
  const closer = await userPage(browser, "agent5@acme.test");
  await unlock(closer);
  const theirs = (await (await closer.request.get("/api/w/demo/crm/board?period=month")).json()) as { submissions: unknown };
  expect(theirs.submissions).toBeNull();
});
