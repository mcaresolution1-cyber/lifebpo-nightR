import { type Browser, expect, type Page, test } from "@playwright/test";
import { PASSWORD, sidebar, userPage } from "./helpers";

// Seeded partner agency (scripts/seed.ts): TruePromise&Legacy, manager1@ and writer1-2@truepromise.test.
const PIN = "582047";
const AGENCY = "TruePromise&Legacy";
type List = { leads: { id: string; status: string; writer: { id: string } | null; agency: { name: string } | null }[] };

/** Signs in on the agency's own sign-in page and unlocks the CRM with the PIN. */
async function agencyPage(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/a/truepromise-legacy");
  await expect(page.getByTestId("portal-brand")).toContainText(AGENCY);
  await expect(page.getByText("Final expense writing agency")).toBeVisible();
  await expect(page.getByText("Nightrr")).toHaveCount(0);
  await page.getByLabel("Company email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  // Their portal opens on the CRM, under the agency's name.
  await expect(page).toHaveURL(/\/w\/demo\/crm/);
  await expect(page.getByRole("heading", { name: `${AGENCY} CRM` })).toBeVisible();
  await page.getByLabel("CRM PIN").fill(PIN);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByTestId("crm-brand")).toHaveText(`${AGENCY} CRM`);
  return page;
}

const leads = async (page: Page, view = "all") => {
  const res = await page.request.get(`/api/w/demo/crm/leads?view=${view}`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as List).leads;
};

test("an agency's writers see only their own branded portal and only their own leads", async ({ browser }) => {
  const writer = await agencyPage(browser, "writer1@truepromise.test");
  await expect(writer).toHaveTitle(new RegExp(`${AGENCY.replace("&", "&")}$`));
  await expect(sidebar(writer).getByTestId("workspace-title")).toHaveText(AGENCY);
  await expect(sidebar(writer).getByRole("link", { name: `${AGENCY} CRM` })).toBeVisible();
  for (const hidden of ["Home", "People", "Leaderboard", "Workflows", "Admin console"])
    await expect(sidebar(writer).getByRole("link", { name: hidden, exact: true })).toHaveCount(0);
  await expect(writer.getByText("Demo Contact Center")).toHaveCount(0);
  const tabs = writer.getByRole("navigation", { name: "CRM" });
  await expect(tabs.getByRole("link")).toHaveText(["Overview", "My Queue", "Closed Deals"]);

  // Their queue: the leads assigned to them, all of them the agency's.
  await writer.goto("/w/demo/crm/queue");
  const mine = await leads(writer, "queue");
  expect(mine.length).toBeGreaterThan(0);
  for (const l of mine) expect(l.agency?.name).toBe(AGENCY);
  await writer.getByRole("button", { name: mine[0]!.id }).first().click();
  await expect(writer.getByRole("dialog").or(writer.getByText("Closer → Writing agent")).first()).toBeVisible();
  await expect(writer.getByLabel("Writing agent", { exact: true })).toHaveCount(0); // writers cannot reassign

  // The company's pages are closed to them.
  await writer.goto("/w/demo");
  await expect(writer).toHaveURL(/\/w\/demo\/crm/);
  for (const path of ["/w/demo/leaderboard", "/w/demo/workflows", "/w/demo/attendance", "/w/demo/crm/leaderboard"])
    expect((await writer.goto(path))?.status(), path).toBe(404);
  expect((await writer.request.get("/api/w/demo/crm/board")).status()).toBe(403);
  // Their directory holds only their own agency.
  await writer.goto("/w/demo/people");
  await expect(writer.getByText("Maya Okafor").first()).toBeVisible();
  await expect(writer.getByText("@acme.test")).toHaveCount(0);

  // Signed out, this browser comes back to the agency's sign-in page.
  await writer.context().clearCookies({ name: "better-auth.session_token" });
  await writer.goto("/w/demo/crm").catch(() => {}); // the redirect can abort the first navigation
  await expect(writer).toHaveURL(/\/a\/truepromise-legacy\?next=/);
  await expect(writer.getByText(`Sign in to ${AGENCY}`)).toBeVisible();
  // Even the company's sign-in address brings this browser back to the agency, until they choose the company's.
  await writer.goto("/login");
  await expect(writer).toHaveURL(/\/a\/truepromise-legacy$/);
  await writer.getByRole("link", { name: "Company sign-in" }).click();
  await expect(writer).toHaveURL(/\/login\?company=1/);
  await expect(writer.getByTestId("portal-brand")).toHaveCount(0);
  await writer.goto("/login");
  await expect(writer).toHaveURL(/\/login$/);
});

test("the company sends leads to the agency; its manager shares them out; the agency's work comes back", async ({ browser }) => {
  const leader = await userPage(browser, "teamlead1@acme.test");
  await leader.goto("/w/demo/crm");
  await leader.getByLabel("CRM PIN").fill(PIN);
  await leader.getByRole("button", { name: "Unlock" }).click();
  await expect(leader.getByRole("link", { name: "Overview" }).first()).toBeVisible();

  // The manager's queue: leads sent to the agency and not yet shared out.
  const manager = await agencyPage(browser, "manager1@truepromise.test");
  await expect(manager.getByTestId("crm-brand").locator("..")).toContainText("Agency manager");
  await manager.getByRole("link", { name: "Agency leads" }).click();
  await expect(manager.getByRole("heading", { name: "Waiting to be shared out" })).toBeVisible();
  const pool = await leads(manager, "pool");
  expect(pool.length).toBeGreaterThan(0);
  const id = pool[0]!.id;

  await manager.getByRole("button", { name: id }).first().click();
  const picker = manager.getByLabel("Writing agent", { exact: true });
  await expect(picker.locator("option")).toHaveText([
    `${AGENCY} queue (not shared out yet)`,
    "Daniel Reyes",
    "Maya Okafor", // the manager can take a lead too
    "Priya Nair",
  ]);
  await picker.selectOption({ label: "Daniel Reyes" });
  await expect(manager.getByText("Assignment saved")).toBeVisible();
  await expect.poll(async () => (await leads(manager, "pool")).some((l) => l.id === id)).toBe(false);

  // Daniel (writer1) now has it, and records an outcome: the company's closer and leader hear about it.
  const writer = await agencyPage(browser, "writer1@truepromise.test");
  expect((await leads(writer)).map((l) => l.id)).toContain(id);
  await writer.goto(`/w/demo/crm/queue?lead=${id}`);
  await writer.getByRole("button", { name: "Verified" }).click();
  await writer.getByRole("button", { name: "Save outcome" }).click();
  await expect(writer.getByText("Verified recorded")).toBeVisible();

  // The company's leader sees the agency on the lead, can filter by agency, and assign to it.
  await leader.goto("/w/demo/crm/applications");
  await leader.getByLabel("Agency").selectOption({ label: AGENCY });
  await expect(leader.getByRole("cell", { name: new RegExp(`\\(${AGENCY}\\)`) }).first()).toBeVisible();
  const all = await leads(leader);
  const own = all.find((l) => !l.agency && l.status === "AWAITING_REVIEW");
  if (own) {
    await leader.goto(`/w/demo/crm/applications?lead=${own.id}`);
    await leader
      .getByLabel("Writing agent", { exact: true })
      .selectOption({ label: `${AGENCY} queue: their manager shares it out` });
    await expect(leader.getByText("Assignment saved")).toBeVisible();
    await expect.poll(async () => (await leads(manager, "pool")).some((l) => l.id === own.id)).toBe(true);
  }
});

test("admins set up the agency and invite its people from Admin console → Agencies", async ({ browser }) => {
  const owner = await userPage(browser, "owner1@acme.test");
  await owner.goto("/w/demo/admin/agencies");
  await expect(owner.getByTestId("agency-list")).toContainText(AGENCY);
  await expect(owner.getByLabel("Their sign-in page")).toHaveValue(/\/a\/truepromise-legacy$/);
  await expect(owner.getByTestId("agency-people")).toContainText("manager1@truepromise.test");

  // Only the agency's domain can be invited.
  await owner.getByLabel(`Their ${AGENCY} email`).fill("someone@gmail.com");
  await owner.getByRole("button", { name: "Send invite" }).click();
  await expect(owner.getByText(/Only @truepromise\.test addresses can join/)).toBeVisible();
  await owner.getByLabel(`Their ${AGENCY} email`).fill("new.writer@truepromise.test");
  await owner.getByRole("button", { name: "Send invite" }).click();
  const link = await owner.getByRole("textbox", { name: "Agency invite link" }).inputValue();
  expect(link).toMatch(/\/a\/truepromise-legacy\/invite\//);

  // The invite opens on the agency's branded page.
  const invitee = await (await browser.newContext()).newPage();
  await invitee.goto(link);
  await expect(invitee.getByTestId("portal-brand")).toContainText(AGENCY);
  await expect(invitee.getByText(`Join ${AGENCY}`)).toBeVisible();
  await invitee.getByLabel("Full name").fill("Nora Writer");
  await invitee.getByLabel("Password", { exact: true }).fill("Strong-Password-42");
  await invitee.getByLabel("Confirm password").fill("Strong-Password-42");
  await invitee.getByRole("button", { name: "Create account and join" }).click();
  await expect(invitee).toHaveURL(/\/w\/demo\/crm/);
  await expect(invitee.getByRole("heading", { name: `${AGENCY} CRM` })).toBeVisible();
  await expect(invitee.getByTestId("crm-no-key")).toBeVisible();

  // A non-admin cannot open the page or its API.
  const agent = await userPage(browser, "agent20@acme.test");
  expect((await agent.goto("/w/demo/admin/agencies"))?.status()).toBe(404);
  expect((await agent.request.get("/api/w/demo/admin/agencies")).status()).toBe(403);
});

test("seeded round trip: a closer's application goes to a TruePromise&Legacy writer and comes back marked", async ({
  browser,
}) => {
  type Mine = { leads: { id: string; status: string; returned: boolean; agency: { name: string } | null }[] };
  // The writer has the closer's new application waiting in their queue.
  const writer = await agencyPage(browser, "writer1@truepromise.test");
  expect((await leads(writer, "queue")).some((l) => l.status === "AWAITING_REVIEW")).toBe(true);

  // The closer sees two applications the agency marked and returned, with the writer's reason.
  const closer = await userPage(browser, "agent1@acme.test");
  await closer.goto("/w/demo/crm");
  await closer.getByLabel("CRM PIN").fill(PIN);
  await closer.getByRole("button", { name: "Unlock" }).click();
  await expect(closer.getByRole("link", { name: "Overview" }).first()).toBeVisible();
  const res = await closer.request.get("/api/w/demo/crm/leads?view=mine");
  const mine = ((await res.json()) as Mine).leads;
  const back = mine.filter((l) => l.returned && l.agency?.name === AGENCY);
  expect(back.map((l) => l.status).sort()).toEqual(expect.arrayContaining(["CALL_AGAIN", "UNABLE_TO_CONTACT"]));
  const unable = back.find((l) => l.status === "UNABLE_TO_CONTACT")!;
  await closer.goto(`/w/demo/crm/mine?lead=${unable.id}`);
  await expect(closer.getByText("Returned to the closer").first()).toBeVisible();
  await expect(closer.getByText(/Voicemail twice at the number on file/).first()).toBeVisible();
});
