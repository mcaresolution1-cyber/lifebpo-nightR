import { type Browser, expect, type Page } from "@playwright/test";

export const PASSWORD = "Demo-Password-123";

export async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Company email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/w\/demo/);
}

/** The seeded Tech Administration (not a member of any workspace) lands on /tech. */
export async function signInTech(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Company email").fill("tech@acme.test");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/tech$/);
}

export async function userPage(browser: Browser, email: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, email);
  // Wait until the socket is connected and synced before acting.
  await expect(
    page
      .getByRole("region", { name: "Chats" })
      .or(page.getByRole("region", { name: "Pinned" }))
      .first(),
  ).toBeVisible();
  return page;
}

export function sidebar(page: Page) {
  return page.getByRole("complementary", { name: "Sidebar" });
}

/** Opens (or creates) a DM with the person whose email starts with `emailPrefix`; returns their display name. */
export async function openDm(page: Page, emailPrefix: string): Promise<string> {
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Start a chat" });
  await dialog.getByRole("textbox", { name: "Search people" }).fill(emailPrefix);
  await dialog.getByRole("option").first().click();
  await dialog.getByRole("button", { name: "Open chat" }).click();
  await expect(page).toHaveURL(/\/w\/demo\/c\//);
  return (await page.locator("main header h2").textContent())?.trim() ?? "";
}
