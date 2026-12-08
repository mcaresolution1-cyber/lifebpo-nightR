import { expect, type Page, test } from "@playwright/test";
import { openDm, userPage } from "./helpers";

function composer(page: Page) {
  return page.getByRole("textbox", { name: /^Message / });
}

async function send(page: Page, text: string) {
  await composer(page).click();
  await composer(page).pressSequentially(text);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("log").getByTestId("message").filter({ hasText: text })).toBeVisible();
}

function tool(page: Page, name: string) {
  return page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name });
}

/** Opens the DM both people share, from each side. */
async function pair(browser: Parameters<typeof userPage>[0], a: string, b: string) {
  const pa = await userPage(browser, `${a}@acme.test`);
  const pb = await userPage(browser, `${b}@acme.test`);
  await openDm(pa, `${b}@`);
  await openDm(pb, `${a}@`);
  return { pa, pb };
}

test("polls: create, vote and see results live", async ({ browser }) => {
  const { pa, pb } = await pair(browser, "agent12", "agent13");
  const q = `Lunch ${Date.now().toString(36)}?`;

  await pa.getByRole("button", { name: "Create a poll" }).click();
  const dialog = pa.getByRole("dialog", { name: "Create a poll" });
  await dialog.getByLabel("Question").fill(q);
  await dialog.getByLabel("Option 1").fill("Biryani");
  await dialog.getByLabel("Option 2").fill("Karahi");
  await dialog.getByRole("button", { name: "Post poll" }).click();

  const pollA = pa.getByTestId("poll").filter({ hasText: q });
  const pollB = pb.getByTestId("poll").filter({ hasText: q });
  await expect(pollA).toBeVisible();
  await expect(pollB).toBeVisible();
  await pollB.getByRole("radio", { name: /Karahi/ }).click();
  await expect(pollB.getByRole("radio", { name: /Karahi/ })).toHaveAttribute("aria-checked", "true");
  await expect(pollA.getByText("1 person voted")).toBeVisible();
  await expect(pollA.getByRole("radio", { name: /Karahi/ })).toContainText("1 · 100%");

  await pollA.getByRole("button", { name: "Close poll" }).click();
  await expect(pollB.getByText(/Closed/)).toBeVisible();
  await expect(pollB.getByRole("radio", { name: /Biryani/ })).toBeDisabled();
});

test("to-dos: create from a message, assign, move on the board and export", async ({ browser }) => {
  const { pa, pb } = await pair(browser, "agent14", "agent15");
  const text = `Call back customer ${Date.now().toString(36)}`;
  await send(pa, text);

  const msg = pa.getByRole("log").getByTestId("message").filter({ hasText: text });
  await msg.hover();
  await msg.getByRole("button", { name: "Message actions" }).click();
  await pa.getByRole("menuitem", { name: "Create to-do" }).click();
  const dialog = pa.getByRole("dialog", { name: "New to-do" });
  await expect(dialog.getByLabel("Title")).toHaveValue(text);
  // Assign to the other person in the DM.
  const options = await dialog.getByLabel("Assignee").locator("option").allTextContents();
  const other = options.find((o) => o !== "Nobody" && o !== "Me")!;
  await dialog.getByLabel("Assignee").selectOption({ label: other });
  await dialog.getByLabel("Priority").selectOption("HIGH");
  await dialog.getByRole("button", { name: "Add to-do" }).click();

  // B is told, and finds it in their own list.
  await expect(pb.locator("[data-sonner-toast]").filter({ hasText: "assigned you a to-do" })).toBeVisible();
  await tool(pb, "To-dos").click();
  const panel = pb.getByTestId("panel-todos");
  await panel.getByRole("tab", { name: "My to-dos" }).click();
  const card = panel.getByTestId("todo").filter({ hasText: text });
  await expect(card).toBeVisible();
  await expect(card).toContainText("High");

  // Move it on the board (the status control is the keyboard alternative to dragging).
  await panel.getByRole("button", { name: "Board view" }).click();
  await card.getByLabel("Status").selectOption("IN_PROGRESS");
  await expect(panel.getByTestId("column-IN_PROGRESS").getByTestId("todo").filter({ hasText: text })).toBeVisible();

  // A sees the change live in the conversation's shared list.
  await tool(pa, "To-dos").click();
  const aCard = pa.getByTestId("panel-todos").getByTestId("todo").filter({ hasText: text });
  await expect(aCard.getByLabel("Status")).toHaveValue("IN_PROGRESS");
  await aCard.getByRole("button", { name: "Mark as done" }).click();
  await expect(panel.getByTestId("column-DONE").getByTestId("todo").filter({ hasText: text })).toBeVisible();

  // CSV report.
  const href = await panel.getByRole("link", { name: "Download report (CSV)" }).getAttribute("href");
  const res = await pb.request.get(href!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("text/csv");
  expect(await res.text()).toContain(text);
});

test("notes: two people edit the same note live, with version history", async ({ browser }) => {
  const { pa, pb } = await pair(browser, "agent16", "agent17");
  const title = `Handover ${Date.now().toString(36)}`;

  await tool(pa, "Notes").click();
  const panelA = pa.getByTestId("panel-notes");
  await panelA.getByLabel("New note title").fill(title);
  await panelA.getByRole("button", { name: "Create" }).click();
  await expect(panelA.getByText("All changes saved")).toBeVisible();
  const editorA = panelA.getByRole("textbox", { name: "Note text" });
  await editorA.click();
  await pa.keyboard.type("Queue was long this morning.");
  await expect(panelA.getByText("All changes saved")).toBeVisible();

  await tool(pb, "Notes").click();
  const panelB = pb.getByTestId("panel-notes");
  await panelB.getByTestId("note-item").filter({ hasText: title }).click();
  const editorB = panelB.getByRole("textbox", { name: "Note text" });
  await expect(editorB).toContainText("Queue was long this morning.");
  await expect(panelA.getByText("1 other person editing")).toBeVisible();

  // B types; A sees it without reloading.
  await editorB.click();
  await pb.keyboard.press("Control+End");
  await pb.keyboard.press("Enter");
  await pb.keyboard.type("Server restarted at 9.");
  await expect(editorA).toContainText("Server restarted at 9.");

  // Save a version, change the text, then restore the version.
  await panelA.getByRole("button", { name: "Save version" }).click();
  await expect(pa.locator("[data-sonner-toast]").filter({ hasText: "Version saved" })).toBeVisible();
  await editorA.click();
  await pa.keyboard.press("Control+End");
  await pa.keyboard.type(" Temporary text.");
  await expect(editorB).toContainText("Temporary text.");
  await panelA.getByRole("button", { name: "History" }).click();
  await panelA.getByRole("list", { name: "Versions" }).getByRole("button").first().click();
  pa.once("dialog", (d) => void d.accept());
  await panelA.getByRole("button", { name: "Restore this version" }).click();
  await expect(editorB).not.toContainText("Temporary text.");
  await expect(editorB).toContainText("Server restarted at 9.");
});

test("reminders: remind me about a message", async ({ browser }) => {
  // The worker delivers due reminders every 20 seconds, so allow for a full cycle or two.
  test.setTimeout(90_000);
  const page = await userPage(browser, "agent18@acme.test");
  await openDm(page, "agent19@");
  const text = `Check invoice ${Date.now().toString(36)}`;
  await send(page, text);

  const msg = page.getByRole("log").getByTestId("message").filter({ hasText: text });
  await msg.hover();
  await msg.getByRole("button", { name: "Message actions" }).click();
  await page.getByRole("menuitem", { name: "Custom…" }).click();
  const dialog = page.getByRole("dialog", { name: "Remind me about this message" });
  await dialog.getByLabel("Remind about").fill(text);
  // Due now: the worker checks every 20 seconds.
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  await dialog
    .getByLabel("When")
    .fill(
      `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`,
    );
  await dialog.getByRole("button", { name: "Set reminder" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Reminder set" })).toBeVisible();

  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Reminders" }).click();
  await expect(page.getByTestId("panel-reminders").getByTestId("reminder").filter({ hasText: text })).toBeVisible();

  // Delivered: an alert that opens the message it is about...
  await page.goto("/w/demo");
  const alert = page.locator("[data-sonner-toast]").filter({ hasText: text });
  await expect(alert).toBeVisible({ timeout: 60_000 });
  await alert.getByRole("button", { name: "Open" }).click();
  await expect(page).toHaveURL(/msg=/);
  await expect(page.getByRole("log").getByTestId("message").filter({ hasText: text })).toBeVisible();
  // ...and a note in "message myself" that links back to it.
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "Start a chat" }).getByRole("button", { name: "Message myself" }).click();
  const note = page.getByTestId("reminder-message").filter({ hasText: text });
  await expect(note).toBeVisible();
  await note.getByRole("link", { name: "View message" }).click();
  await expect(page.getByRole("log").getByTestId("message").filter({ hasText: text })).toBeVisible();
});
