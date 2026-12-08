import { expect, test } from "@playwright/test";
import { sidebar, userPage } from "./helpers";

test("check in, take a break and show up on the team board", async ({ browser }) => {
  // Managers are not on the seeded roster, so checking in works at any hour.
  const manager = await userPage(browser, "manager2@acme.test");
  await sidebar(manager).getByRole("link", { name: "Attendance", exact: true }).click();
  await expect(manager.getByRole("heading", { name: "Attendance" })).toBeVisible();
  await expect(manager.getByText("You are not on the roster today. You can still check in.")).toBeVisible();

  await manager.getByRole("button", { name: "Check in" }).click();
  await expect(manager.getByRole("status")).toContainText("Checked in at");
  await manager.getByRole("button", { name: "Start break" }).click();
  await expect(manager.getByRole("status")).toContainText("On break since");
  await manager.getByRole("button", { name: "End break" }).click();
  await expect(manager.getByRole("status")).toContainText("Checked in at");

  await manager.getByRole("button", { name: "Team board" }).click();
  const row = manager.getByRole("row").filter({ hasText: "Not on the roster" });
  await expect(row).toHaveCount(1);

  // Roster: put the first person on the morning shift for the first day of the week; it sticks.
  await manager.getByRole("button", { name: "Roster" }).click();
  const cell = manager.getByRole("combobox", { name: / on / }).first();
  await cell.selectOption({ label: "Morning" });
  await manager.reload();
  await manager.getByRole("button", { name: "Roster" }).click();
  await expect(manager.getByRole("combobox", { name: / on / }).first()).toHaveValue(/.+/);

  await manager.getByRole("button", { name: "My shift" }).click();
  await manager.getByRole("button", { name: "Check out" }).click();
  await manager.getByRole("dialog").getByRole("button", { name: "Check out" }).click();
  await expect(manager.getByRole("status")).toContainText("Checked out at");
});

test("leads: duplicate warning, masked details with logged reveal, stage cards in the channel", async ({ browser }) => {
  const owner = await userPage(browser, "owner1@acme.test");
  await sidebar(owner).getByRole("link", { name: "Leads", exact: true }).click();
  await expect(owner.getByRole("heading", { name: "Leads" })).toBeVisible();
  await expect(owner.getByRole("region", { name: "New" })).toBeVisible();

  await owner.getByRole("button", { name: "New lead" }).click();
  const form = owner.getByRole("dialog", { name: "New lead" });
  await form.getByLabel("Customer name").fill("Morgan Testcase");
  // Same number as a seeded lead (fictional 555-01xx range).
  await form.getByLabel("Phone").fill("(202) 555-0110");
  await form.getByLabel("Date of birth").fill("1970-02-03");
  await form.getByLabel("Address").fill("1 Example Road, Faketown");
  await form.getByLabel("Post updates in").selectOption({ label: "#solar-leads" });
  await form.getByRole("button", { name: "Create lead" }).click();
  await expect(form.getByRole("alert")).toContainText("A lead with this phone number already exists");
  await form.getByRole("button", { name: "Save anyway as a duplicate" }).click();

  const lead = owner.getByRole("dialog").filter({ hasText: "Morgan Testcase" });
  await expect(lead.getByTestId("lead-phone")).toHaveText("•••• 0110");
  await expect(lead.getByText(/Same phone number as L-10/)).toBeVisible();
  await lead.getByRole("button", { name: "Show personal details" }).click();
  await expect(lead.getByTestId("lead-phone")).toHaveText("2025550110");
  await expect(lead.getByText("1 Example Road, Faketown")).toBeVisible();

  await lead.getByLabel("Move to").selectOption({ label: "Verification" });
  await lead.getByRole("button", { name: "Move", exact: true }).click();
  await expect(owner.getByText("Moved to Verification.")).toBeVisible();
  await expect(lead.getByRole("list").getByText("New → Verification")).toBeVisible();
  await owner.keyboard.press("Escape");
  await expect(
    owner
      .getByRole("region", { name: /^Verification/ })
      .getByTestId("lead-card")
      .filter({ hasText: "Morgan Testcase" }),
  ).toBeVisible();

  // The card in the channel shows the stage change and no personal data.
  await sidebar(owner)
    .getByRole("link", { name: /solar-leads/ })
    .click();
  const card = owner.getByTestId("lead-message").filter({ hasText: "Morgan Testcase" }).last();
  await expect(card).toContainText("Verification");
  await expect(card).not.toContainText("0110");

  // The reveal is in the audit log.
  await owner.goto("/w/demo/admin/audit");
  await expect(owner.getByText("lead.pii_viewed").first()).toBeVisible();
});

test("an agent cannot open a lead that is not theirs", async ({ browser }) => {
  const agent = await userPage(browser, "agent24@acme.test");
  await sidebar(agent).getByRole("link", { name: "Leads", exact: true }).click();
  await expect(agent.getByRole("heading", { name: "Leads" })).toBeVisible();
  await expect(agent.getByTestId("lead-card").filter({ hasText: "Morgan Testcase" })).toHaveCount(0);
  const res = await agent.request.get("/api/w/demo/leads?q=Morgan");
  expect(await res.json()).toEqual([]);
});

test("leaderboard shows the team's ranking and target, and team leads can change it", async ({ browser }) => {
  const owner = await userPage(browser, "owner1@acme.test");
  await sidebar(owner).getByRole("link", { name: "Leaderboard", exact: true }).click();
  await owner.getByLabel("Team", { exact: true }).selectOption({ label: "Solar Day" });
  await expect(owner.getByRole("region", { name: "Team total" })).toContainText("/ 5");
  await expect(owner.getByRole("heading", { name: "Ranking" })).toBeVisible();

  await owner.getByLabel("Per person (optional)").fill("2");
  await owner.getByRole("button", { name: "Save target" }).click();
  await expect(owner.getByRole("region", { name: "Team total" })).toContainText("Goal per person: 2");

  await owner.getByRole("button", { name: "Show table" }).click();
  await expect(owner.getByRole("columnheader", { name: "Rank" })).toBeVisible();
});
