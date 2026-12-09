import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("agents cannot invite or open the admin page", async ({ page }) => {
  await signIn(page, "agent1@acme.test");
  await expect(page.getByRole("button", { name: "Invite people" })).toHaveCount(0);
  const res = await page.goto("/w/demo/admin/members");
  expect(res?.status()).toBe(404);
});

test("non-members get 404 for a workspace", async ({ page }) => {
  await signIn(page, "agent1@acme.test");
  const res = await page.goto("/w/some-other-workspace");
  expect(res?.status()).toBe(404);
});

test("admin changes a role, and deactivation removes access immediately", async ({ page, browser }) => {
  const agentPage = await (await browser.newContext()).newPage();
  await signIn(agentPage, "agent2@acme.test");

  await signIn(page, "admin1@acme.test");
  await page.goto("/w/demo/admin/members");
  const row = page.getByRole("listitem").filter({ hasText: "agent2@acme.test" });

  await row.getByLabel(/Role for/).selectOption("TEAM_LEAD");
  await expect(page.getByText(/is now Team Lead/)).toBeVisible();

  // Admins cannot promote someone to Admin (their own level).
  await expect(row.getByLabel(/Role for/).locator("option", { hasText: "Admin" })).toHaveCount(0);

  await row.getByRole("button", { name: "Deactivate" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Deactivate" }).click();
  await expect(row.getByText("Deactivated")).toBeVisible();

  await agentPage.reload();
  await expect(agentPage.getByText("Not found")).toBeVisible();
  await agentPage.goto("/");
  await expect(agentPage).toHaveURL(/\/no-workspace/);

  await row.getByRole("button", { name: "Reactivate" }).click();
  await expect(row.getByText("Deactivated")).toHaveCount(0);
});

test("sign out everywhere ends the member's sessions", async ({ page, browser }) => {
  const agentPage = await (await browser.newContext()).newPage();
  await signIn(agentPage, "agent3@acme.test");

  await signIn(page, "owner1@acme.test");
  await page.goto("/w/demo/admin/members");
  const row = page.getByRole("listitem").filter({ hasText: "agent3@acme.test" });
  await row.getByRole("button", { name: "Sign out everywhere" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText("Sessions reset")).toBeVisible();

  // The open tab is sent to sign-in live, over the socket, without a reload.
  await expect(agentPage).toHaveURL(/\/login/);
  await agentPage.goto("/w/demo");
  await expect(agentPage).toHaveURL(/\/login/);
});
