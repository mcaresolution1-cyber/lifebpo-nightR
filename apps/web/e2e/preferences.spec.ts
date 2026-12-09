import { expect, type Page, test } from "@playwright/test";
import { openDm, sidebar, userPage } from "./helpers";

function composer(page: Page) {
  return page.getByRole("textbox", { name: /^Message / });
}

async function send(page: Page, text: string) {
  await composer(page).click();
  await composer(page).pressSequentially(text);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("log").getByTestId("message").filter({ hasText: text })).toBeVisible();
}

function toasts(page: Page) {
  return page.locator("[data-sonner-toast]");
}

async function openUserMenu(page: Page, name: string) {
  await sidebar(page)
    .getByRole("button", { name: new RegExp(name) })
    .first()
    .click();
}

test("custom status, live notifications and per-chat mute", async ({ browser }) => {
  const a = await userPage(browser, "agent10@acme.test");
  const b = await userPage(browser, "agent11@acme.test");
  const bName = await openDm(a, "agent11@");
  const tag = Date.now().toString(36);

  // B sets a status; A sees it in the DM header without reloading.
  await openUserMenu(b, bName);
  await b.getByRole("menuitem", { name: "Set a status" }).click();
  const dialog = b.getByRole("dialog", { name: "Set a status" });
  await dialog.getByRole("button", { name: /In a meeting/ }).click();
  await expect(dialog.getByLabel("Clear after")).toHaveValue("1h");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(toasts(b).filter({ hasText: "Status set" })).toBeVisible();
  await expect(a.locator("main header").getByText("In a meeting")).toBeVisible();

  // B is on the home page, so a new DM pops up as an in-app alert with the sender and text.
  await send(a, `ping ${tag}`);
  const alert = toasts(b).filter({ hasText: `ping ${tag}` });
  await expect(alert).toBeVisible();
  await alert.getByRole("button", { name: "Open" }).click();
  await expect(b).toHaveURL(/\/w\/demo\/c\//);
  await expect(
    b
      .getByRole("log")
      .getByTestId("message")
      .filter({ hasText: `ping ${tag}` }),
  ).toBeVisible();

  // Mute the chat from its header bell: the sidebar marks it, and new messages no longer alert.
  await b.locator("main header").getByRole("button", { name: "Notifications" }).click();
  await b.getByRole("menuitem", { name: "Mute for 1 hour" }).click();
  await expect(toasts(b).filter({ hasText: "Muted for 1 hour" })).toBeVisible();
  await expect(b.locator("main header").getByRole("button", { name: "Notifications (muted)" })).toBeVisible();
  const row = sidebar(b).getByRole("listitem").filter({ hasText: tag });
  await expect(row.getByLabel("Muted")).toBeVisible();
  await b.goto("/w/demo");
  await send(a, `quiet ${tag}`);
  await expect(
    sidebar(b)
      .getByRole("link")
      .filter({ hasText: `quiet ${tag}` }),
  ).toBeVisible();
  await b.waitForTimeout(2_000); // give the notification job time to run, if it were going to alert
  await expect(toasts(b).filter({ hasText: `quiet ${tag}` })).toHaveCount(0);

  // Unmute from the sidebar menu: alerts come back.
  await row.hover();
  await row.getByRole("button", { name: /^Options for / }).click();
  await b.getByRole("menuitem", { name: "Unmute" }).click();
  await expect(toasts(b).filter({ hasText: "Unmuted" })).toBeVisible();
  await send(a, `loud ${tag}`);
  await expect(toasts(b).filter({ hasText: `loud ${tag}` })).toBeVisible();

  // Pausing notifications from the user menu silences everything until resumed.
  await openUserMenu(b, bName);
  await b.getByRole("menuitem", { name: "For 1 hour" }).click();
  await expect(sidebar(b).getByLabel("Notifications paused")).toBeVisible();
  await send(a, `paused ${tag}`);
  await expect(
    sidebar(b)
      .getByRole("link")
      .filter({ hasText: `paused ${tag}` }),
  ).toBeVisible();
  await b.waitForTimeout(2_000);
  await expect(toasts(b).filter({ hasText: `paused ${tag}` })).toHaveCount(0);
  await openUserMenu(b, bName);
  await b.getByRole("menuitem", { name: "Resume notifications" }).click();
  await expect(sidebar(b).getByLabel("Notifications paused")).toHaveCount(0);
});

test("notification preferences are saved", async ({ browser }) => {
  const p = await userPage(browser, "agent12@acme.test");
  await p.goto("/w/demo/settings");
  // The switch flipping proves the page is hydrated; then wait for each save so a reload cannot outrun it.
  await p.getByRole("switch", { name: "Pause notifications on a schedule" }).click();
  await expect(p.getByRole("switch", { name: "Pause notifications on a schedule" })).toHaveAttribute("aria-checked", "true");
  const saved = () => p.waitForResponse((r) => r.url().endsWith("/me/prefs") && r.request().method() === "PATCH" && r.ok());
  await Promise.all([saved(), p.getByLabel("Sound", { exact: true }).selectOption("pop")]);
  await Promise.all([saved(), p.getByLabel("Email me about unread messages").selectOption("DAILY")]);
  await p.getByRole("button", { name: "Sat", exact: true }).click();
  await p.getByLabel("Choose a coworker").selectOption({ index: 1 });
  await p.getByRole("button", { name: "Add", exact: true }).click();
  await expect(p.getByRole("button", { name: /^Stop alerts for / })).toBeVisible();

  await p.waitForLoadState("networkidle");
  await p.reload();
  await expect(p.getByLabel("Sound", { exact: true })).toHaveValue("pop");
  await expect(p.getByLabel("Email me about unread messages")).toHaveValue("DAILY");
  await expect(p.getByRole("switch", { name: "Pause notifications on a schedule" })).toHaveAttribute("aria-checked", "true");
  await expect(p.getByRole("button", { name: "Sat", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(p.getByRole("button", { name: /^Stop alerts for / })).toBeVisible();
});

test("shortcuts, Urdu with right-to-left layout, connection check and installable app", async ({ browser }) => {
  const p = await userPage(browser, "agent13@acme.test");

  await p.keyboard.press("Control+/");
  const help = p.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(help).toBeVisible();
  await expect(help.getByText("Next unread chat")).toBeVisible();
  await p.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await p.locator("main").click({ position: { x: 5, y: 5 } });
  await p.keyboard.press("Shift+?");
  await expect(help).toBeVisible();
  await p.keyboard.press("Escape");
  await p.keyboard.press("Alt+ArrowDown");
  await expect(p).toHaveURL(/\/w\/demo\/c\//);

  await p.goto("/w/demo/connection");
  await expect(p.getByText(/Reachable in \d+ ms/)).toBeVisible();
  await expect(p.getByText(/Connected over websocket/)).toBeVisible();

  await p.goto("/w/demo/settings");
  await p.getByLabel("Display language").selectOption("ur");
  await expect(p.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(p.locator("html")).toHaveAttribute("lang", "ur");
  await expect(p.getByRole("heading", { name: "پروفائل اور ترجیحات" })).toBeVisible();
  await expect(p.getByRole("link", { name: "ہوم" })).toBeVisible();
  await p.getByLabel("ڈسپلے کی زبان").selectOption("en");
  await expect(p.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(p.getByRole("heading", { name: "Profile and preferences" })).toBeVisible();

  const manifest = await p.request.get("/manifest.webmanifest");
  expect(manifest.ok()).toBe(true);
  expect(await manifest.json()).toMatchObject({ display: "standalone", start_url: "/" });
  const sw = await p.request.get("/sw.js");
  expect(sw.ok()).toBe(true);
  expect(await sw.text()).toContain('addEventListener("push"');
  await expect
    .poll(() => p.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration("/"))?.active)))
    .toBe(true);
});
