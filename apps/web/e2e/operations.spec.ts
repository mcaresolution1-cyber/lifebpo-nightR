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
  await manager.getByRole("button", { name: /^Short break/ }).click();
  await expect(manager.getByRole("status")).toContainText("Short break since");
  await manager.getByRole("button", { name: "End break" }).click();
  await expect(manager.getByRole("status")).toContainText("Checked in at");

  await manager.getByRole("button", { name: "Team board" }).click();
  const row = manager.getByRole("row").filter({ hasText: "Not on the roster" });
  await expect(row.first()).toBeVisible();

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

test("leaderboard: team leads enter results, the ranking and target follow", async ({ browser }) => {
  const owner = await userPage(browser, "owner1@acme.test");
  await sidebar(owner).getByRole("link", { name: "Leaderboard", exact: true }).click();
  await expect(owner.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  await owner.getByRole("radiogroup", { name: "Team" }).getByRole("radio", { name: "Solar Day" }).click();
  await expect(owner.getByRole("region", { name: "Team target" })).toContainText("of 5");
  await expect(owner.getByRole("radiogroup", { name: "Measure" }).getByRole("radio", { name: "Sales" })).toHaveAttribute(
    "aria-checked",
    "true",
  );

  // Enter a result that puts the first person on top.
  const results = owner.getByRole("region", { name: "Enter results" });
  const first = results.getByRole("spinbutton").first();
  const name = (await results.locator("label").nth(1).textContent())!.trim();
  await first.fill("99");
  await expect(results.getByText("1 unsaved")).toBeVisible();
  await results.getByRole("button", { name: "Save results" }).click();
  // They take first place on the podium, and the ranked list below holds everyone else.
  await expect(owner.getByRole("region", { name: "Podium" })).toContainText(`Place 1: ${name}`);
  await expect(owner.getByRole("region", { name: "Ranking" })).not.toContainText(name);

  await owner.getByLabel("Per person").fill("2");
  await owner.getByRole("button", { name: "Save target" }).click();
  await expect(owner.getByRole("region", { name: "Team target" })).toContainText("Goal per person: 2");

  // Transfers are a separate measure.
  await owner.getByRole("radio", { name: "Transfers" }).click();
  await expect(owner.getByRole("radio", { name: "Transfers" })).toHaveAttribute("aria-checked", "true");
});
