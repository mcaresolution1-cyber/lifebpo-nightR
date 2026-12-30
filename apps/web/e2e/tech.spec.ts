import { expect, test } from "@playwright/test";
import { signIn, signInTech } from "./helpers";

test("only the Tech Administration can open the Tech panel", async ({ page }) => {
  await signIn(page, "owner1@acme.test");
  expect((await page.goto("/tech"))?.status()).toBe(404);
  expect((await page.request.get("/api/tech/workspaces")).status()).toBe(404);
  expect((await page.request.post("/api/tech/workspaces", { data: { name: "Nope", slug: "nope" } })).status()).toBe(404);
});

test("the Tech Administration creates a workspace with a Super Admin invite, manages it and deletes it", async ({ page }) => {
  await signInTech(page);
  await expect(page.getByTestId("tech-ws-demo")).toContainText("Demo Contact Center");

  await page.getByLabel("Name", { exact: true }).fill("Life BPO Lahore");
  await expect(page.getByLabel("URL")).toHaveValue("life-bpo-lahore");
  await page.getByLabel("First Super Admin (optional)").fill("lahore.boss@acme.test");
  await page.getByRole("button", { name: "Create workspace" }).click();
  const notice = page.getByTestId("super-admin-invite");
  await expect(notice).toContainText("lahore.boss@acme.test");
  await expect(notice.getByRole("textbox", { name: "Invite link" })).toHaveValue(/\/invite\/[A-Za-z0-9_-]+$/);
  const row = page.getByTestId("tech-ws-life-bpo-lahore");
  await expect(row).toContainText("lahore.boss@acme.test (invited)");

  await row.getByRole("link", { name: "Manage" }).click();
  await expect(page.getByRole("heading", { name: "Life BPO Lahore" })).toBeVisible();
  await expect(page.getByText("lahore.boss@acme.test")).toBeVisible();
  await page.getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByText("Invite revoked.")).toBeVisible();

  await page.getByRole("button", { name: "Delete workspace…" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Delete forever" })).toBeDisabled();
  await dialog.getByLabel("Workspace URL").fill("life-bpo-lahore");
  await dialog.getByRole("button", { name: "Delete forever" }).click();
  await expect(page).toHaveURL(/\/tech$/);
  await expect(page.getByTestId("tech-ws-life-bpo-lahore")).toHaveCount(0);
});

test("the Tech Administration appoints Super Admins and works in a workspace's Admin console without being a member", async ({
  page,
}) => {
  await signInTech(page);
  await page.goto("/tech/w/demo");
  const pick = page.getByLabel("Or make an existing member a Super Admin");
  const value = await pick.locator("option", { hasText: "admin2@acme.test" }).getAttribute("value");
  await pick.selectOption(value!);
  await page.getByRole("button", { name: "Make Super Admin" }).click();
  await expect(page.getByText(/is now a Super Admin/)).toBeVisible();
  const superAdmins = page.getByTestId("super-admins");
  await expect(superAdmins).toContainText("admin2@acme.test");
  await superAdmins
    .getByRole("listitem")
    .filter({ hasText: "admin2@acme.test" })
    .getByRole("button", { name: /Remove .* as Super Admin/ })
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "Make Admin" }).click();
  await expect(page.getByText(/is now an Admin/)).toBeVisible();
  await expect(superAdmins).not.toContainText("admin2@acme.test");

  // The workspace's own Admin console, in the Tech frame: no chat sidebar, and the Super Admin role can be given.
  await page.getByRole("link", { name: "Open Admin console" }).click();
  await expect(page).toHaveURL(/\/w\/demo\/admin\/[a-z-]+$/);
  await expect(page.getByTestId("tech-workspace-name")).toHaveText("Demo Contact Center");
  await expect(page.getByRole("region", { name: "Chats" })).toHaveCount(0);
  await page.goto("/w/demo/admin/members");
  const row = page.getByRole("listitem").filter({ hasText: "agent3@acme.test" });
  await expect(row.getByLabel(/Role for/).locator("option", { hasText: "Super Admin" })).toHaveCount(1);
  await row.getByLabel(/Role for/).selectOption("TEAM_LEAD");
  await expect(page.getByText(/is now Team Lead/)).toBeVisible();
  await row.getByLabel(/Role for/).selectOption("AGENT");
  await expect(page.getByText(/is now Agent/)).toBeVisible();
  // The Tech Administration is not one of the people.
  await expect(page.getByRole("listitem").filter({ hasText: "tech@acme.test" })).toHaveCount(0);

  // Every section of the Admin console opens (the CRM seat is for members only, so it is not offered).
  const sections = await page
    .getByRole("navigation", { name: "Admin console" })
    .getByRole("link")
    .evaluateAll((links) => links.map((l) => (l as HTMLAnchorElement).pathname));
  expect(sections.length).toBeGreaterThan(8);
  expect(sections).not.toContain("/w/demo/admin/crm");
  for (const path of sections) expect((await page.goto(path))?.status(), path).toBe(200);
  expect((await page.goto("/w/demo/admin/crm"))?.status()).toBe(404);

  // Everything outside the Admin console stays closed: chats, CRM and their APIs.
  expect((await page.goto("/w/demo"))?.status()).toBe(404);
  expect((await page.goto("/w/demo/crm"))?.status()).toBe(404);
  expect((await page.request.get("/api/w/demo/conversations")).status()).toBe(404);
  expect((await page.request.get("/api/w/demo/admin/teams")).status()).toBe(200);
});
