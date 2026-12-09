import { expect, test } from "@playwright/test";
import { sidebar, userPage } from "./helpers";

test("the AI assistant stays off until a key is set and an admin turns it on", async ({ browser }) => {
  // The test server has no ANTHROPIC_API_KEY, so nothing can reach the Claude API.
  const owner = await userPage(browser, "owner1@acme.test");
  await owner.goto("/w/demo/admin/integrations");
  const card = owner.getByRole("region", { name: "AI assistant" });
  await expect(card.getByText("Off", { exact: true })).toBeVisible();
  await expect(card.getByText(/set ANTHROPIC_API_KEY/)).toBeVisible();
  await expect(card.getByRole("switch", { name: "Assistant on" })).toBeDisabled();

  await owner.goto("/w/demo");
  await sidebar(owner).getByRole("link", { name: "general" }).click();
  await expect(owner.getByRole("heading", { name: "general" })).toBeVisible();
  await expect(owner.getByRole("button", { name: "Pinned messages" })).toBeVisible();
  await expect(owner.getByRole("button", { name: "Assistant" })).toHaveCount(0);

  // The API refuses too.
  const res = await owner.request.post("/api/w/demo/assistant", {
    data: { conversationId: "00000000-0000-4000-8000-000000000000", kind: "summary" },
    headers: { origin: new URL(owner.url()).origin },
  });
  expect(res.status()).toBe(403);
  await owner.context().close();
});
