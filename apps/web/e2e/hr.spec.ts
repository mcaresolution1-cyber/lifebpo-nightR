import { type APIRequestContext, expect, test } from "@playwright/test";
import { sidebar, userPage } from "./helpers";

/** Minutes after midnight now, in the seeded workspace's time zone (Asia/Karachi). */
function karachiMinutes() {
  const [h, m] = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(new Date())
    .split(":")
    .map(Number);
  return h! * 60 + m!;
}
const karachiToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(),
  );

async function userId(request: APIRequestContext) {
  return ((await (await request.get("/api/auth/get-session")).json()) as { user: { id: string } }).user.id;
}

async function rosterToday(hr: APIRequestContext, name: string, start: number, end: number, userIds: string[]) {
  const shift = await hr.post("/api/w/demo/attendance/shifts", {
    data: { name, startMinute: start, endMinute: end, graceMinutes: 15 },
  });
  expect(shift.status()).toBe(200);
  const day = karachiToday();
  const res = await hr.put("/api/w/demo/attendance/roster", {
    data: { userIds, shiftId: ((await shift.json()) as { id: string }).id, from: day, to: day },
  });
  expect(res.status()).toBe(200);
}

test("HR runs attendance and monitoring for the line, not for Owners, Admins, CRM or permissions", async ({ browser }) => {
  const hr = await userPage(browser, "hr1@acme.test");
  await sidebar(hr).getByRole("link", { name: "Attendance", exact: true }).click();
  for (const tab of ["Team board", "Roster", "Shifts", "Breaks and monitoring"])
    await expect(hr.getByRole("button", { name: tab })).toBeVisible();

  // The monitoring policy is editable, except who among Admins and HR is monitored.
  await hr.getByRole("button", { name: "Breaks and monitoring" }).click();
  await expect(hr.getByRole("checkbox", { name: "Agents" })).toBeEnabled();
  await expect(hr.getByRole("checkbox", { name: "Admins" }).first()).toBeDisabled();
  await hr.getByLabel("Idle after (minutes)").fill("6");
  await hr.getByRole("button", { name: "Save policy" }).click();
  await expect(hr.getByText("Monitoring policy saved.")).toBeVisible();

  // Owners' and Admins' shifts are not HR's.
  const owner = await userPage(browser, "owner1@acme.test");
  const admin = await userPage(browser, "admin2@acme.test");
  const denied = await hr.request.put("/api/w/demo/attendance/roster", {
    data: { userIds: [await userId(admin.request)], shiftId: null, from: karachiToday(), to: karachiToday() },
  });
  expect(denied.status()).toBe(403);
  expect(((await denied.json()) as { error: string }).error).toMatch(/Super Admin or Admin/);

  // No admin console sections (permissions, security, audit) and no CRM without a key.
  expect((await hr.request.get("/api/w/demo/admin/permissions")).status()).toBeGreaterThanOrEqual(400);
  await hr.goto("/w/demo/admin/permissions");
  await expect(hr.getByRole("heading", { name: "Permissions" })).toHaveCount(0);
  await hr.goto("/w/demo/crm");
  await expect(hr.getByTestId("crm-no-key")).toBeVisible();

  // The HR column is in the Owner's permission matrix, and the HR actions are in the audit log.
  await owner.goto("/w/demo/admin/permissions");
  await expect(owner.getByRole("columnheader", { name: "HR" })).toBeVisible();
  await owner.goto("/w/demo/admin/audit");
  await expect(owner.locator("td", { hasText: "monitoring.policy_changed" }).first()).toBeVisible();
});

test("check-in prompt at shift start; the lock screen an hour after the shift; HR extends it", async ({ browser }) => {
  const now = karachiMinutes();
  // The shifts below must fit inside today in Karachi.
  test.skip(now < 330 || now > 1430, "Needs a Karachi time between 05:30 and 23:50.");
  const hr = await userPage(browser, "hr1@acme.test");
  const early = await userPage(browser, "agent15@acme.test");
  const late = await userPage(browser, "agent16@acme.test");
  const lateName = ((await (await late.request.get("/api/auth/get-session")).json()) as { user: { name: string } }).user.name;

  // A shift that started three minutes ago: the prompt shows, and checking in clears it.
  await rosterToday(hr.request, "E2E started", now - 3, Math.min(now + 300, 1439), [await userId(early.request)]);
  await early.reload();
  const prompt = early.getByTestId("checkin-prompt");
  await expect(prompt).toContainText("Your shift starts now — check in to access Nightrr.");
  await sidebar(hr).getByRole("link", { name: "Attendance", exact: true }).click();
  await hr.getByRole("button", { name: "Team board" }).click();
  await hr.getByLabel("Only people who have not checked in").check();
  await expect(hr.getByRole("row").filter({ hasText: "Not checked in" }).first()).toBeVisible();
  await prompt.getByRole("button", { name: "Check in" }).click();
  await expect(prompt).toHaveCount(0);

  // A shift that ended two hours ago, still checked in: locked on the next page load, and every API refuses.
  await rosterToday(hr.request, "E2E ended", now - 320, now - 120, [await userId(late.request)]);
  expect((await late.request.post("/api/w/demo/attendance/me", { data: { action: "check_in" } })).status()).toBe(200);
  await late.reload();
  const lock = late.getByTestId("shift-lock");
  await expect(lock).toContainText("Access is locked. Contact HR/your admin if you need more time.");
  await expect(lock).toContainText("Your shift ended at");
  await expect(sidebar(late)).toHaveCount(0);
  expect((await late.request.get("/api/w/demo/conversations")).status()).toBe(423);

  // HR gives an hour more from the Team board: the lock lifts by itself, and the audit log has it.
  await hr.reload();
  await hr.getByRole("button", { name: "Team board" }).click();
  const row = hr.getByRole("row").filter({ hasText: lateName });
  await expect(row.getByText("Locked out")).toBeVisible();
  await row.getByRole("combobox", { name: `More time for ${lateName}` }).selectOption("60");
  await row.getByRole("button", { name: "Extend" }).click();
  await expect(hr.getByText(`${lateName} has more time.`)).toBeVisible();
  await expect(lock).toHaveCount(0, { timeout: 15_000 });
  await expect(sidebar(late)).toBeVisible();

  // Owners and Admins are never locked, whatever their shift says.
  const admin = await userPage(browser, "admin1@acme.test");
  const owner = await userPage(browser, "owner1@acme.test");
  const day = karachiToday();
  const shifts = (await (await owner.request.get("/api/w/demo/attendance/shifts")).json()) as { id: string; name: string }[];
  await owner.request.put("/api/w/demo/attendance/roster", {
    data: { userIds: [await userId(admin.request)], shiftId: shifts.find((s) => s.name === "E2E ended")!.id, from: day, to: day },
  });
  await admin.request.post("/api/w/demo/attendance/me", { data: { action: "check_in" } });
  await admin.reload();
  await expect(admin.getByTestId("shift-lock")).toHaveCount(0);
  await expect(sidebar(admin)).toBeVisible();
  await admin.request.post("/api/w/demo/attendance/me", { data: { action: "check_out" } });

  await owner.goto("/w/demo/admin/audit");
  await expect(owner.locator("td", { hasText: "shift.lock_extended" }).first()).toBeVisible();
  // Clean up: the agent checks out.
  expect((await late.request.post("/api/w/demo/attendance/me", { data: { action: "check_out" } })).status()).toBe(200);
});
