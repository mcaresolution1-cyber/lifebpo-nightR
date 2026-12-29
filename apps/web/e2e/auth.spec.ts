import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("redirects signed-out visitors to sign in", async ({ page }) => {
  await page.goto("/w/demo");
  await expect(page).toHaveURL(/\/login\?next=%2Fw%2Fdemo/);
});

test("rejects a wrong password", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Company email").fill("agent1@acme.test");
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText("Wrong email or password");
});

test("the public sign-up endpoint is closed (invite-only)", async ({ request }) => {
  const res = await request.post("/api/auth/sign-up/email", {
    data: { name: "Intruder", email: "intruder@acme.test", password: "Some-Password-123" },
    headers: { origin: "http://localhost:3100" },
  });
  expect(res.status()).toBe(403);
  const outsider = await request.post("/api/auth/sign-up/email", {
    data: { name: "Outsider", email: "someone@gmail.com", password: "Some-Password-123" },
    headers: { origin: "http://localhost:3100" },
  });
  expect(outsider.status()).toBe(403);
  expect(await outsider.text()).toContain("company email");
});

test("signs in, shows the shell, and signs out", async ({ page }) => {
  await signIn(page, "owner1@acme.test");
  await expect(page.getByRole("heading", { level: 1, name: "Demo Contact Center" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Workspaces" })).toBeVisible();

  await page.getByRole("button", { name: "Directory" }).click();
  const directory = page.getByRole("complementary", { name: "Directory" });
  await directory.getByLabel("Search people").fill("agent1@");
  await expect(directory.getByText("agent1@acme.test")).toBeVisible();

  await page.getByRole("button", { name: /Super Admin$/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
});
