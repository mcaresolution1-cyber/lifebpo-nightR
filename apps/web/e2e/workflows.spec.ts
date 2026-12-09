import { expect, test } from "@playwright/test";
import { sidebar, userPage } from "./helpers";

test("an admin adds a form, an agent sends it and the approver decides from My tasks", async ({ browser }) => {
  const suffix = Date.now().toString(36);
  const owner = await userPage(browser, "owner1@acme.test");
  await owner.goto("/w/demo/admin/workflows");
  await expect(owner.getByRole("heading", { name: "Workflows" })).toBeVisible();
  // The seed added the starter set.
  await expect(owner.getByText("Leave request", { exact: true })).toBeVisible();

  await owner.getByRole("button", { name: "New workflow" }).click();
  const editor = owner.getByRole("form", { name: "New workflow" });
  await editor.getByLabel("Name", { exact: true }).fill(`Shift swap ${suffix}`);
  await editor.getByLabel("Field 1 label").fill("Swap with whom and when?");
  await editor.getByLabel("Step 1 approver").selectOption("role");
  await editor.getByLabel("Step 1 role").selectOption("OWNER");
  await editor.getByRole("button", { name: "Save workflow" }).click();
  await expect(owner.getByText(`Shift swap ${suffix}`)).toBeVisible();

  const agent = await userPage(browser, "agent3@acme.test");
  await sidebar(agent).getByRole("link", { name: "Workflows", exact: true }).click();
  await agent.getByRole("button", { name: new RegExp(`Shift swap ${suffix}`) }).click();
  await agent.getByLabel("Swap with whom and when?").fill(`Tuesday night with a teammate ${suffix}`);
  await agent.getByRole("button", { name: "Send request" }).click();
  const sent = agent.getByRole("dialog");
  await expect(sent).toContainText(`Shift swap ${suffix}`);
  await expect(sent).toContainText("In progress");
  await expect(sent.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await agent.keyboard.press("Escape");

  await sidebar(owner).getByRole("link", { name: "Workflows", exact: true }).click();
  await owner.getByRole("button", { name: "My tasks" }).click();
  await owner.getByRole("button", { name: new RegExp(`Tuesday night with a teammate ${suffix}`) }).click();
  const task = owner.getByRole("dialog");
  // Rejecting needs a reason.
  await task.getByRole("button", { name: "Reject" }).click();
  await expect(owner.getByText("Say why you are rejecting it.")).toBeVisible();
  await task.getByLabel("Comment").fill("Fine, enjoy.");
  await task.getByRole("button", { name: "Approve" }).click();
  await expect(task).toContainText("Approved");
  await expect(task).toContainText("Fine, enjoy.");

  // The requester sees the outcome live under My processes.
  await agent.getByRole("button", { name: "My processes" }).click();
  await expect(agent.getByRole("button", { name: new RegExp(`Shift swap ${suffix}.*Approved`) })).toBeVisible();
});
