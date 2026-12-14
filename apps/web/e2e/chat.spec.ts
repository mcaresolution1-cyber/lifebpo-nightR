import { expect, type Page, test } from "@playwright/test";
import { sidebar, userPage } from "./helpers";

async function send(page: Page, text: string) {
  const box = page.getByRole("textbox", { name: /^Message / });
  await box.fill(text);
  await box.press("Enter");
}

test("direct messages arrive live with unread counts, typing and read receipts", async ({ browser }) => {
  const manager = await userPage(browser, "manager1@acme.test");
  const agent = await userPage(browser, "agent1@acme.test");

  // Start a DM with Ctrl+K.
  await manager.keyboard.press("Control+k");
  const dialog = manager.getByRole("dialog", { name: "Start a chat" });
  await dialog.getByRole("textbox", { name: "Search people" }).fill("agent1@");
  await dialog.getByRole("option").first().click();
  await dialog.getByRole("button", { name: "Open chat" }).click();
  await expect(manager).toHaveURL(/\/w\/demo\/c\//);

  const text = `Shift starts in 10 minutes ${Date.now().toString(36)}`;
  await send(manager, text);
  await expect(manager.getByText(text)).toBeVisible();

  // The agent sees the new chat appear with an unread badge, without reloading.
  const row = sidebar(agent).getByRole("link").filter({ hasText: text });
  await expect(row).toBeVisible();
  await expect(row.getByLabel("1 unread")).toBeVisible();

  await row.click();
  await expect(agent.getByRole("log").getByText(text)).toBeVisible();
  await expect(row.getByLabel("1 unread")).toHaveCount(0);

  // The manager's message turns to "Read" (blue double tick).
  await expect(manager.getByLabel("Read").last()).toBeVisible();
  await expect(manager.getByTestId("delivery").last()).toHaveAttribute("data-state", "read");

  // Each sender's role shows with the same icon and colour used across TeamHub.
  const msgRow = agent.getByTestId("message").filter({ hasText: text });
  await expect(msgRow.getByTestId("role-tag")).toHaveText("Manager");
  await expect(msgRow.getByTestId("role-mark")).toHaveAttribute("data-role", "MANAGER");
  await expect(agent.locator("main header").getByTestId("role-tag")).toHaveText("Manager");
  await expect(manager.locator("main header").getByTestId("role-tag")).toHaveText("Agent");

  // Typing indicator.
  await agent.getByRole("textbox", { name: /^Message / }).pressSequentially("On my way", { delay: 30 });
  await expect(manager.getByText(/is typing…/)).toBeVisible();
  await agent.getByRole("textbox", { name: /^Message / }).press("Enter");
  await expect(manager.getByRole("log").getByText("On my way")).toBeVisible();
  await expect(manager.getByText(/is typing…/)).toHaveCount(0);
});

test("a new public channel can be found and joined, and messages flow both ways", async ({ browser }) => {
  const lead = await userPage(browser, "teamlead1@acme.test");
  const agent = await userPage(browser, "agent2@acme.test");
  const name = `floor-${Date.now().toString(36)}`;

  await sidebar(lead).getByRole("button", { name: "New" }).click();
  await lead.getByRole("menuitem", { name: "New channel" }).click();
  const create = lead.getByRole("dialog", { name: "Create a channel" });
  await create.getByLabel("Name").fill(name);
  await create.getByRole("button", { name: "Next" }).click();
  await lead
    .getByRole("dialog")
    .getByRole("button", { name: /^Create/ })
    .click();
  await expect(lead).toHaveURL(/\/w\/demo\/c\//);
  await send(lead, "Welcome to the floor channel");

  await sidebar(agent).getByRole("button", { name: "New" }).click();
  await agent.getByRole("menuitem", { name: "Browse channels" }).click();
  const browse = agent.getByRole("dialog", { name: "Join public channels" });
  await browse.getByRole("textbox", { name: "Search channels" }).fill(name);
  await browse.getByRole("listitem").filter({ hasText: name }).getByRole("button", { name: "Join" }).click();
  await expect(agent).toHaveURL(/\/w\/demo\/c\//);
  await expect(agent.getByRole("log").getByText("Welcome to the floor channel")).toBeVisible();

  await send(agent, "Joined, thanks");
  await expect(lead.getByRole("log").getByText("Joined, thanks")).toBeVisible();
});

test("people outside a private channel cannot open it", async ({ browser }) => {
  const lead = await userPage(browser, "teamlead2@acme.test");
  const name = `private-${Date.now().toString(36)}`;
  await sidebar(lead).getByRole("button", { name: "New" }).click();
  await lead.getByRole("menuitem", { name: "New channel" }).click();
  const create = lead.getByRole("dialog", { name: "Create a channel" });
  await create.getByLabel("Name").fill(name);
  await create.getByRole("radio", { name: /Private/ }).check();
  await create.getByRole("button", { name: "Next" }).click();
  await lead
    .getByRole("dialog")
    .getByRole("button", { name: /^Create/ })
    .click();
  await expect(lead).toHaveURL(/\/w\/demo\/c\//);
  const url = lead.url();

  const outsider = await userPage(browser, "agent3@acme.test");
  const res = await outsider.goto(url);
  expect(res?.status()).toBe(404);
  const api = await outsider.request.get(`${url.replace("/w/demo/c/", "/api/w/demo/conversations/")}/messages`);
  expect(api.status()).toBe(404);
});

test("channel admins give a channel an icon and colour; actions are stamped with the time for everyone", async ({ browser }) => {
  const lead = await userPage(browser, "teamlead3@acme.test");
  const name = `style-${Date.now().toString(36)}`;
  await sidebar(lead).getByRole("button", { name: "New" }).click();
  await lead.getByRole("menuitem", { name: "New channel" }).click();
  const create = lead.getByRole("dialog", { name: "Create a channel" });
  await create.getByLabel("Name").fill(name);
  await create.getByRole("button", { name: "Next" }).click();
  await lead
    .getByRole("dialog")
    .getByRole("button", { name: /^Create/ })
    .click();
  await expect(lead).toHaveURL(/\/w\/demo\/c\//);

  // Channel names in the sidebar are bold and coloured.
  const row = sidebar(lead).getByRole("link").filter({ hasText: name });
  await expect(row.locator("[data-color]")).toHaveCSS("font-weight", "700");

  await lead.getByRole("button", { name: "Conversation details" }).click();
  const details = lead.getByRole("complementary", { name: "Conversation details" });
  await details.getByRole("button", { name: "Choose an icon" }).click();
  await lead.getByRole("textbox", { name: "Search emoji" }).fill("rocket");
  await lead.getByRole("listbox", { name: "Emoji" }).getByRole("button").first().click();
  await expect(row.getByTestId("conversation-icon")).toHaveText("🚀");
  await details.getByRole("radio", { name: "Violet" }).click();
  await expect(row.locator("[data-color]")).toHaveAttribute("data-color", "violet");

  // Each change is stamped in the chat with its time.
  const log = lead.getByRole("log");
  await expect(log.locator('[data-testid="activity-stamp"][data-type="icon"]')).toContainText("set the channel icon to 🚀");
  const colour = log.locator('[data-testid="activity-stamp"][data-type="color"]');
  await expect(colour).toContainText("changed the channel colour to violet");
  await expect(colour.locator("time")).toHaveText(/\d{1,2}:\d{2}/);
});

test("people are asked once to turn on on-screen notifications", async ({ browser }) => {
  const agent = await userPage(browser, "agent3@acme.test");
  await agent.evaluate(() => localStorage.removeItem("teamhub:notify-prompt-dismissed"));
  await agent.reload();
  const prompt = agent.getByTestId("notify-prompt");
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", { name: /Not now|Dismiss/ }).click();
  await expect(prompt).toHaveCount(0);
  await agent.reload();
  await expect(agent.getByRole("log").or(agent.locator("main")).first()).toBeVisible();
  await expect(agent.getByTestId("notify-prompt")).toHaveCount(0);
});
