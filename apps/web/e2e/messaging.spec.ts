import { expect, type Locator, type Page, test } from "@playwright/test";
import { openDm, sidebar, userPage } from "./helpers";

// 64×48 PNG, generated for the test.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAIAAAAuKetIAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAfUlEQVRoge2SAQkAURSDlsScF9FYF2M8/sAAOhY+T5O6AQuwviK7kHdJ3YAFWF+RXci7pG7AAqyvyC7kXVI3YAHWV2QX8i6pG7AA6yuyC3mX1A1YgPUV2YW8S+oGLMD6iuxC3iV1AxZgfUV2Ie+SugELsL4iu5B3Sd2AxwN+UX1o8ehqlvIAAAAASUVORK5CYII=",
  "base64",
);

function composer(page: Page) {
  return page.getByRole("textbox", { name: /^Message / });
}

function message(page: Page, text: string | RegExp): Locator {
  return page.getByRole("log").getByTestId("message").filter({ hasText: text });
}

async function menuAction(page: Page, msg: Locator, action: string | RegExp) {
  await msg.hover();
  await msg.getByRole("button", { name: "Message actions" }).click();
  await page.getByRole("menuitem", { name: action }).click();
}

test("rich text, mentions, reactions, quotes, threads and edits", async ({ browser }) => {
  const lead = await userPage(browser, "teamlead3@acme.test");
  const agent = await userPage(browser, "agent5@acme.test");
  const agentName = await openDm(lead, "agent5@");
  const tag = Date.now().toString(36);

  // Formatting with shortcuts, and a mention picked from the suggestions.
  const box = composer(lead);
  await box.click();
  await box.pressSequentially(`Check ${tag} `);
  await lead.keyboard.press("Control+b");
  await box.pressSequentially("urgent");
  await lead.keyboard.press("Control+b");
  await box.pressSequentially(` @${agentName.slice(0, 4)}`);
  await lead
    .getByRole("option", { name: new RegExp(agentName) })
    .first()
    .waitFor();
  await lead.keyboard.press("Enter");
  await box.pressSequentially("please");
  await lead.keyboard.press("Enter");

  const sent = message(lead, `Check ${tag}`).first(); // the quote reply below also contains this text
  await expect(sent.locator("strong", { hasText: "urgent" })).toBeVisible();
  await expect(sent.locator("[data-mention]")).toHaveText(`@${agentName}`);

  // The agent sees the message live, with their mention highlighted.
  await sidebar(agent).getByRole("link").filter({ hasText: tag }).click();
  const received = message(agent, `Check ${tag}`).first();
  await expect(received.locator("strong", { hasText: "urgent" })).toBeVisible();
  await expect(received.locator("[data-mention]")).toHaveClass(/bg-amber/);

  // Reaction from the agent shows up for the lead, with who reacted.
  await received.hover();
  await received.getByRole("button", { name: "React with 👍" }).click();
  await expect(sent.getByTestId("reaction")).toHaveAttribute("aria-label", /reacted with 👍/);
  await expect(sent.getByTestId("reaction")).toContainText("1");

  // Reply with quote.
  await menuAction(agent, received, "Reply with quote");
  await expect(agent.getByTestId("quote-banner")).toBeVisible();
  await composer(agent).pressSequentially(`On it ${tag}`);
  await composer(agent).press("Enter");
  await expect(message(lead, `On it ${tag}`).getByTestId("quoted")).toContainText("urgent");

  // Thread: the lead replies in a thread; the agent sees the summary and opens it.
  await sent.hover();
  await sent.getByRole("button", { name: "Reply in thread" }).click();
  const thread = lead.getByTestId("thread-panel");
  await thread.getByRole("textbox", { name: "Reply in thread" }).pressSequentially(`thread reply ${tag}`);
  await thread.getByRole("textbox", { name: "Reply in thread" }).press("Enter");
  await expect(thread.getByText(`thread reply ${tag}`)).toBeVisible();
  await expect(received.getByTestId("thread-summary")).toHaveText(/1 reply/);
  await received.getByTestId("thread-summary").click();
  await expect(agent.getByTestId("thread-panel").getByText(`thread reply ${tag}`)).toBeVisible();

  // Edit: the change and the "edited" label reach the other side.
  await menuAction(lead, sent, "Edit");
  const edit = lead.getByRole("textbox", { name: "Edit message" });
  await edit.press("End");
  await edit.pressSequentially(" today");
  await edit.press("Enter");
  await expect(received).toContainText("please today");
  await expect(received).toContainText("(edited)");
});

test("files, search, pins and favorites", async ({ browser }) => {
  const lead = await userPage(browser, "teamlead4@acme.test");
  await openDm(lead, "agent6@");
  const tag = `report${Date.now().toString(36)}`;

  // Attach an image and a text file, then send them with a message.
  await lead.getByTestId("file-input").setInputFiles([
    { name: "floor-plan.png", mimeType: "image/png", buffer: PNG },
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from(`notes for ${tag}`) },
  ]);
  await expect(lead.getByRole("button", { name: "Remove notes.txt" })).toBeVisible();
  await expect(lead.getByRole("button", { name: "Send" })).toBeEnabled();
  await composer(lead).pressSequentially(`Shift ${tag} attached`);
  await composer(lead).press("Enter");

  const msg = message(lead, tag);
  // The worker measures the image and makes a preview; it then shows inline and opens in the lightbox.
  await expect(msg.getByTestId("attachment-image")).toBeVisible({ timeout: 20_000 });
  await msg.getByTestId("attachment-image").click();
  await expect(lead.getByRole("dialog", { name: "floor-plan.png" })).toBeVisible();
  await lead.keyboard.press("Escape");

  const download = msg.getByRole("link", { name: "Download notes.txt" });
  const res = await lead.request.get((await download.getAttribute("href"))!);
  expect(res.status()).toBe(200);
  expect(await res.text()).toBe(`notes for ${tag}`);
  expect(res.headers()["content-disposition"]).toMatch(/^attachment/);

  // Pin, then find it in the pinned list.
  await menuAction(lead, msg, "Pin to conversation");
  await expect(msg.getByText("Pinned by you")).toBeVisible();
  await lead.getByRole("button", { name: "Pinned messages" }).click();
  await expect(lead.getByRole("dialog").getByText(tag)).toBeVisible();
  await lead.keyboard.press("Escape");

  // Favorite, then see it in the Favorites panel.
  await menuAction(lead, msg, "Add to favorites");
  await lead.getByRole("button", { name: "Favorites" }).click();
  await expect(lead.getByTestId("panel-favorites").getByText(tag)).toBeVisible();

  // Search: full text with highlighted matches; files by name.
  await lead.getByRole("button", { name: "Search" }).click();
  const panel = lead.getByTestId("panel-search");
  await panel.getByRole("searchbox", { name: "Search" }).fill(tag);
  await expect(panel.getByTestId("search-hit").locator("mark")).toHaveText(new RegExp(tag, "i"));
  await panel.getByRole("tab", { name: "Files" }).click();
  await panel.getByRole("searchbox", { name: "Search" }).fill("floor-plan");
  await expect(panel.getByTestId("file-row").filter({ hasText: "floor-plan.png" }).first()).toBeVisible();
});

test("others cannot download files from conversations they are not in", async ({ browser }) => {
  const lead = await userPage(browser, "teamlead1@acme.test");
  await openDm(lead, "agent7@");
  await lead
    .getByTestId("file-input")
    .setInputFiles([{ name: "private.txt", mimeType: "text/plain", buffer: Buffer.from("secret") }]);
  await expect(lead.getByRole("button", { name: "Send" })).toBeEnabled();
  await composer(lead).pressSequentially("private file");
  await composer(lead).press("Enter");
  const href = await message(lead, "private file").getByRole("link", { name: "Download private.txt" }).getAttribute("href");

  const outsider = await userPage(browser, "agent8@acme.test");
  const res = await outsider.request.get(href!);
  expect(res.status()).toBe(404);
});
