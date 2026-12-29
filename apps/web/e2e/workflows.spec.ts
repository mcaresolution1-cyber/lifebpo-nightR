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

// QA 10 Dec: starter workflows must work before anyone is assigned, and move to the people assigned later.
test("a starter workflow nobody is assigned to goes to the Owner, then to the IT approver once assigned", async ({ browser }) => {
  const agent = await userPage(browser, "agent8@acme.test");
  await sidebar(agent).getByRole("link", { name: "Workflows", exact: true }).click();
  await agent.getByRole("button", { name: /IT support/ }).click();
  await agent.getByLabel("Category").selectOption("Headset");
  const problem = `Headset crackles ${Date.now().toString(36)}`;
  await agent.getByLabel("What is wrong?").fill(problem);
  await agent.getByRole("button", { name: "Send request" }).click();
  const sent = agent.getByRole("dialog");
  await expect(sent).toContainText("In progress");
  await expect(sent).toContainText("Nobody holds the IT duty yet, so a Super Admin or Admin decides this step.");
  const ref = /R-\d+/.exec((await sent.textContent()) ?? "")![0];
  await agent.keyboard.press("Escape");

  // It waits in the Owner's My tasks straight away.
  const owner = await userPage(browser, "owner1@acme.test");
  await owner.goto("/w/demo/workflows");
  await owner.getByRole("button", { name: /My tasks/ }).click();
  await expect(owner.getByRole("button", { name: new RegExp(`${ref}\\b`) })).toBeVisible();

  // The admin sees what is unassigned and gives IT to a real person.
  const it = await userPage(browser, "manager2@acme.test");
  const { user } = (await (await it.request.get("/api/auth/get-session")).json()) as { user: { id: string; name: string } };
  await owner.goto("/w/demo/admin/workflows");
  const approvers = owner.getByRole("region", { name: "Approvers" });
  await expect(approvers.getByRole("status")).toContainText("IT duty");
  await approvers.getByLabel("Add IT approver").selectOption(user.id);
  await expect(approvers.getByRole("group", { name: "IT approvers" })).toContainText(user.name);
  await expect(approvers.getByRole("status")).not.toContainText("IT duty");

  // The waiting request is now the IT approver's task; they approve it and the requester sees it done.
  await it.goto("/w/demo/workflows");
  await it.getByRole("button", { name: /My tasks/ }).click();
  await it.getByRole("button", { name: new RegExp(`${ref}\\b`) }).click();
  await expect(it.getByRole("dialog")).toContainText(problem);
  await it.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await expect(it.getByRole("dialog")).toContainText("Approved");
  await agent.getByRole("button", { name: "My processes" }).click();
  await expect(agent.getByRole("button", { name: new RegExp(`IT support.*Approved`) }).first()).toBeVisible();
});

test("the workflow editor can send a step to whoever holds a duty", async ({ browser }) => {
  const suffix = Date.now().toString(36);
  const owner = await userPage(browser, "owner1@acme.test");
  await owner.goto("/w/demo/admin/workflows");
  await owner.getByRole("button", { name: "New workflow" }).click();
  const editor = owner.getByRole("form", { name: "New workflow" });
  await editor.getByLabel("Name", { exact: true }).fill(`Owner sign-off ${suffix}`);
  await editor.getByLabel("Field 1 label").fill("What needs signing?");
  await editor.getByLabel("Step 1 approver").selectOption("duty");
  await editor.getByLabel("Step 1 duty").selectOption("FINANCE");
  await editor.getByRole("button", { name: "Save workflow" }).click();
  await expect(owner.getByText(`Owner sign-off ${suffix}`)).toBeVisible();
  await expect(owner.getByText(`Approval: Finance`).first()).toBeVisible();
});
