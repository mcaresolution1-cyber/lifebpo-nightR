import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("invite flow: only company emails, invitee signs up and joins with the invited role", async ({ page, browser }) => {
  await signIn(page, "manager1@acme.test");
  await page.getByRole("button", { name: "Invite people" }).click();
  const dialog = page.getByRole("dialog");

  // Managers cannot invite above their role, so HOD is not offered.
  await expect(dialog.getByLabel("Role").locator("option", { hasText: "Head of Department" })).toHaveCount(0);

  await dialog.getByLabel("Company email").fill("someone@gmail.com");
  await dialog.getByRole("button", { name: "Send invite" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Only company email addresses");

  await dialog.getByLabel("Company email").fill("New.Hire@acme.test");
  await dialog.getByLabel("Role").selectOption("TEAM_LEAD");
  await dialog.getByRole("button", { name: "Send invite" }).click();
  const link = await dialog.getByRole("textbox", { name: "Invite link" }).inputValue();
  expect(link).toMatch(/\/invite\/[\w-]{20,}$/);

  const invitee = await (await browser.newContext()).newPage();
  await invitee.goto(link);
  await expect(invitee.getByRole("heading", { name: "Join Demo Contact Center" })).toBeVisible();
  await expect(invitee.getByText("new.hire@acme.test")).toBeVisible();
  await invitee.getByLabel("Full name").fill("Nadia Hire");
  await invitee.getByLabel("Password", { exact: true }).fill("Strong-Password-42");
  await invitee.getByLabel("Confirm password").fill("Strong-Password-42");
  await invitee.getByRole("button", { name: "Create account and join" }).click();
  await expect(invitee).toHaveURL(/\/w\/demo$/);
  await expect(invitee.getByText("your role: Team Lead")).toBeVisible();

  // The link is single-use.
  const again = await (await browser.newContext()).newPage();
  await again.goto(link);
  await expect(again.getByRole("heading", { name: "Invite not valid" })).toBeVisible();
});

test("an invalid invite token shows a clear message", async ({ page }) => {
  await page.goto("/invite/not-a-real-token-value-123");
  await expect(page.getByRole("heading", { name: "Invite not valid" })).toBeVisible();
});
