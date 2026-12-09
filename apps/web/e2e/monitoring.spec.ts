import { type Browser, expect, type Page, test } from "@playwright/test";
import { sidebar, signIn, userPage } from "./helpers";

/** Signs in without waiting for the chat list: the consent dialog covers the page first. */
async function monitoredPage(browser: Browser, email: string) {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, email);
  return page;
}

// Activity monitoring is off in the seed. This test turns it on for managers (who are not on the seeded roster, so
// they can clock in at any hour) and turns it off again at the end so the other specs see no consent dialog.

const POLICY = {
  enabled: true,
  captureMinutes: 10,
  idleMinutes: 5,
  retentionDays: 30,
  rawAccessLeads: false,
  rawAccessAdmins: false,
};

/** A real JPEG drawn by the browser, uploaded the way the capture code does. */
async function upload(page: Page) {
  const bytes = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 64;
    c.height = 36;
    const g = c.getContext("2d")!;
    g.fillStyle = "#3478f6";
    g.fillRect(0, 0, 64, 36);
    return Array.from(atob(c.toDataURL("image/jpeg", 0.6).split(",")[1]!), (ch) => ch.charCodeAt(0));
  });
  return page.request.post("/api/w/demo/monitoring/shots", {
    headers: { "content-type": "image/jpeg", "x-file-name": "screenshot.jpg", "x-capture-surface": "monitor" },
    data: Buffer.from(bytes),
  });
}

const tick = (page: Page) =>
  page.request.post("/api/w/demo/monitoring/tick", {
    data: { activeSeconds: 50, idleSeconds: 10, idle: false, sharing: true, idleSource: "page" },
  });

const bar = (page: Page) => page.getByRole("status", { name: "Monitoring status" });

test("monitoring needs consent, runs only on shift outside breaks, and people see their own captures", async ({ browser }) => {
  const owner = await userPage(browser, "owner1@acme.test");
  const on = await owner.request.put("/api/w/demo/monitoring/policy", { data: { ...POLICY, monitoredRoles: ["MANAGER"] } });
  expect(on.status()).toBe(200);
  try {
    // 1. Nothing is captured without an explicit "I agree".
    const agent = await monitoredPage(browser, "manager1@acme.test");
    const dialog = agent.getByRole("dialog", { name: "Activity monitoring at this workspace" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("No keystrokes, clipboard, webcam, microphone");
    expect((await upload(agent)).status()).toBe(409);
    expect((await tick(agent)).status()).toBe(409);
    await dialog.getByRole("button", { name: "I agree" }).click();
    await expect(dialog).toBeHidden();

    // 2. Clocked out: the indicator says so, and the server refuses capture.
    await expect(bar(agent)).toContainText("Monitoring off: you are not clocked in.");
    const offShift = await upload(agent);
    expect(offShift.status()).toBe(409);
    expect(await offShift.json()).toMatchObject({ error: "MONITORING_OFF:clocked_out" });

    // 3. Clocked in: capture is allowed and the indicator is visible on every page.
    await sidebar(agent).getByRole("link", { name: "Attendance", exact: true }).click();
    await agent.getByRole("button", { name: "Check in" }).click();
    await expect(bar(agent)).toContainText("your screen is not shared");
    await expect(agent.getByRole("button", { name: "Share your screen" })).toBeVisible();
    expect((await tick(agent)).status()).toBe(200);
    const shot = await upload(agent);
    expect(shot.status()).toBe(200);
    const { id: shotId } = (await shot.json()) as { id: string };

    // 4. On a break: paused, and the server refuses capture.
    await agent.getByRole("button", { name: /^Lunch/ }).click();
    await expect(bar(agent)).toContainText("Monitoring paused: you are on a break.");
    const onBreak = await upload(agent);
    expect(onBreak.status()).toBe(409);
    expect(await onBreak.json()).toMatchObject({ error: "MONITORING_OFF:on_break" });
    expect((await tick(agent)).status()).toBe(409);
    await agent.getByRole("button", { name: "End break" }).click();
    await expect(bar(agent)).toContainText("your screen is not shared");

    // 5. The person sees their own screenshot, with its deletion countdown.
    await agent.getByRole("button", { name: "My Activity" }).click();
    await expect(agent.getByRole("heading", { name: "My screenshots (1)" })).toBeVisible();
    await expect(agent.getByText("Deleted in 30 days")).toBeVisible();
    const img = agent.getByRole("img", { name: /^Screenshot at/ });
    await expect(img).toBeVisible();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(64);

    // 6. Admins and heads of department get totals only; no screenshots unless the policy lets them, with a reason.
    for (const email of ["admin1@acme.test", "hod1@acme.test"]) {
      const lead = await userPage(browser, email);
      expect((await lead.request.post(`/api/w/demo/monitoring/shots/${shotId}/link`, { data: {} })).status()).toBe(404);
      const ask = await lead.request.post("/api/w/demo/monitoring/access", {
        data: { subjectId: "x", reason: "DISPUTE", details: "Checking a disputed shift.", from: "2026-01-01", to: "2026-01-02" },
      });
      expect(ask.status()).toBe(403);
      await lead.context().close();
    }

    // 7. The owner can open them only through a stated reason; the person sees who, when and why.
    const subjectId = (
      (await (await owner.request.get("/api/w/demo/monitoring/consents")).json()) as { userId: string; consent: string }[]
    ).find((r) => r.consent === "agreed")!.userId;
    expect((await owner.request.post(`/api/w/demo/monitoring/shots/${shotId}/link`, { data: {} })).status()).toBe(404);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const grant = await owner.request.post("/api/w/demo/monitoring/access", {
      data: {
        subjectId,
        reason: "PERFORMANCE_REVIEW",
        details: "Quarterly review of shift notes.",
        from: yesterday,
        to: tomorrow,
      },
    });
    expect(grant.status()).toBe(200);
    const { grantId } = (await grant.json()) as { grantId: string };
    const link = await owner.request.post(`/api/w/demo/monitoring/shots/${shotId}/link`, { data: { grantId } });
    expect(link.status()).toBe(200);
    const { url } = (await link.json()) as { url: string };
    const image = await owner.request.get(url);
    expect(image.status()).toBe(200);
    expect(image.headers()["content-type"]).toBe("image/jpeg");
    // The link is bound to the person it was made for.
    expect((await agent.request.get(url)).status()).toBe(403);

    await agent.reload();
    await agent.getByRole("button", { name: "My Activity" }).click();
    const views = agent.getByRole("row").filter({ hasText: "Quarterly review of shift notes." });
    await expect(views).toContainText("Performance review");
    await expect(views).toContainText("1");

    // 8. Declining still lets someone clock in; nothing is captured.
    const decliner = await monitoredPage(browser, "manager3@acme.test");
    await decliner
      .getByRole("dialog", { name: "Activity monitoring at this workspace" })
      .getByRole("button", { name: "I don't agree" })
      .click();
    expect((await decliner.request.post("/api/w/demo/attendance/me", { data: { action: "check_in" } })).status()).toBe(200);
    const declined = await upload(decliner);
    expect(declined.status()).toBe(409);
    expect(await declined.json()).toMatchObject({ error: "MONITORING_OFF:no_consent" });
    await expect(bar(decliner)).toHaveCount(0);

    // Clean up the shifts so other specs start from the seed.
    for (const p of [agent, decliner])
      expect((await p.request.post("/api/w/demo/attendance/me", { data: { action: "check_out" } })).status()).toBe(200);
  } finally {
    await owner.request.put("/api/w/demo/monitoring/policy", { data: { ...POLICY, enabled: false, monitoredRoles: ["AGENT"] } });
  }
});
