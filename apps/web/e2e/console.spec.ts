import { expect, type Page, test } from "@playwright/test";
import { openDm, sidebar, signIn, userPage } from "./helpers";

const uid = () => Date.now().toString(36);

function composer(page: Page) {
  return page.getByRole("textbox", { name: /^Message / });
}

async function send(page: Page, text: string) {
  await composer(page).click();
  await composer(page).pressSequentially(text);
  await page.keyboard.press("Enter");
}

test("teams shape the headcount, which exports and is audited", async ({ page }) => {
  await signIn(page, "owner1@acme.test");
  await page.goto("/w/demo/admin");
  await expect(page).toHaveURL(/\/admin\/members/);
  const dept = `QA ${uid()}`;

  await page.getByRole("navigation", { name: "Admin console" }).getByRole("link", { name: "Teams" }).click();
  await page.getByRole("button", { name: "New department" }).click();
  await page.getByLabel("New department name").fill(dept);
  await page.getByLabel("New department name").press("Enter");
  const card = page.getByTestId("team-card").filter({ hasText: dept });
  await expect(card).toBeVisible();
  const picker = card.getByLabel(`Add someone to ${dept}`);
  const value = await picker.locator("option", { hasText: "agent24@acme.test" }).getAttribute("value");
  await picker.selectOption(value!);
  await card.getByRole("button", { name: "Add", exact: true }).click();
  await expect(card.getByRole("button", { name: /^Remove .* from / })).toHaveCount(1);

  await page.getByRole("link", { name: "Headcount" }).click();
  await page.getByRole("combobox", { name: "Department", exact: true }).selectOption(dept);
  const table = page.getByTestId("headcount-table");
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table).toContainText("agent24@acme.test");

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export CSV" }).click();
  const csv = await (await download).createReadStream();
  const text = await new Promise<string>((resolve) => {
    let s = "";
    csv.on("data", (c: Buffer) => (s += c.toString()));
    csv.on("end", () => resolve(s));
  });
  expect(text).toContain("agent24@acme.test");
  expect(text).toContain(dept);

  await page.getByRole("link", { name: "Audit log" }).click();
  await page.getByLabel("Area").selectOption("headcount.");
  await page.getByRole("button", { name: "Filter" }).click();
  await expect(page.getByTestId("audit-table")).toContainText("headcount.exported");
  await page.getByRole("button", { name: "Check integrity" }).click();
  await expect(page.getByRole("status")).toContainText("intact");
});

test("the permission matrix changes what a role can do", async ({ page }) => {
  await signIn(page, "owner1@acme.test");
  await page.goto("/w/demo/admin/permissions");
  const box = page.getByRole("checkbox", { name: "Agent: Use @all" });
  await expect(box).not.toBeChecked();
  // Saved on the server first, then shown: click, don't "check".
  await box.click();
  await expect(box).toBeChecked();
  await expect(page.getByRole("button", { name: "Reset Agent: Use @all to the default" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Super Admin: Edit the permission matrix" })).toBeDisabled();
  await page.getByRole("button", { name: "Reset Agent: Use @all to the default" }).click();
  await expect(box).not.toBeChecked();

  await page.goto("/w/demo/admin/analytics");
  await expect(page.getByTestId("analytics")).toContainText("Active people");
  await page.getByRole("button", { name: "Last 7 days" }).click();
  await expect(page.getByRole("button", { name: "Last 7 days" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("figure", { name: "Messages per day" })).toBeVisible();
});

test("bulk import checks a CSV and invites the valid rows", async ({ page }) => {
  await signIn(page, "admin1@acme.test");
  await page.goto("/w/demo/admin/members");
  const fresh = `import-${uid()}@acme.test`;
  const csv = `Email,Role,Location,Department\n${fresh},Agent,WFH,Sales\nagent1@acme.test,Agent,,\nnobody@gmail.com,Agent,,\n`;
  await page.getByLabel("CSV file").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  const preview = page.getByTestId("import-preview");
  await expect(preview).toContainText("1 of 3 rows ready to invite");
  await expect(preview).toContainText("Already a member.");
  await expect(preview).toContainText("Not a company email address.");
  await page.getByRole("button", { name: "Invite 1 person" }).click();
  await expect(page.getByTestId("import-result")).toContainText(fresh);
  await expect(page.getByText(fresh).first()).toBeVisible();
});

test("people are warned before posting card numbers", async ({ browser }) => {
  const page = await userPage(browser, "agent4@acme.test");
  await openDm(page, "agent9@");
  await send(page, "Card is 4111 1111 1111 1111");
  const warning = page.getByTestId("sensitive-warning");
  await expect(warning).toContainText("a payment card number");
  await warning.getByRole("button", { name: "Edit message" }).click();
  await expect(composer(page)).toContainText("4111");
  await composer(page).click();
  await page.keyboard.press("Enter");
  await page.getByTestId("sensitive-warning").getByRole("button", { name: "Send anyway" }).click();
  await expect(page.getByRole("log").getByText("Card is 4111 1111 1111 1111")).toBeVisible();
});

test("a channel admin turns off forwarding and downloads", async ({ browser }) => {
  const lead = await userPage(browser, "teamlead3@acme.test");
  const name = `vault-${uid()}`;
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
  await send(lead, "Restricted notes");
  const msg = lead.getByRole("log").getByTestId("message").filter({ hasText: "Restricted notes" });
  await expect(msg).toBeVisible();

  await lead.getByRole("button", { name: "Conversation details" }).click();
  await lead.getByRole("checkbox", { name: /Turn off forwarding/ }).click();
  await expect(lead.getByRole("checkbox", { name: /Turn off forwarding/ })).toBeChecked();
  await lead.getByRole("button", { name: "Close details" }).click();
  await msg.hover();
  await msg.getByRole("button", { name: "Message actions" }).click();
  await expect(lead.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
  await expect(lead.getByRole("menuitem", { name: "Forward" })).toHaveCount(0);
});

test("signing out other devices from settings", async ({ browser }) => {
  const other = await userPage(browser, "agent9@acme.test");
  const page = await userPage(browser, "agent9@acme.test");
  await page.goto("/w/demo/settings#devices");
  const list = page.getByTestId("sessions");
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list).toContainText("This device");
  await page.getByRole("button", { name: "Sign out all other devices" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  // The other browser is sent to sign-in over the socket.
  await expect(other).toHaveURL(/\/login/);
});

test("agents have no admin console", async ({ page }) => {
  await signIn(page, "agent21@acme.test");
  const res = await page.goto("/w/demo/admin");
  expect(res?.status()).toBe(404);
  expect((await page.request.get("/api/w/demo/admin/audit")).status()).toBe(403);
});

test("admins create a private group for a team without joining it; agents cannot start groups", async ({ browser }) => {
  const owner = await userPage(browser, "owner1@acme.test");
  await owner.goto("/w/demo/admin/channels");
  await expect(owner.getByRole("heading", { name: "Channels and groups" })).toBeVisible();
  const name = `night-team-${uid()}`;
  await owner.getByRole("button", { name: "New channel or group" }).click();
  const create = owner.getByRole("dialog", { name: "New channel or group" });
  await expect(create.getByRole("radio", { name: "Private group" })).toHaveAttribute("aria-checked", "true");
  await create.getByLabel("Name").fill(name);
  const search = create.getByRole("textbox", { name: "Search people to add" });
  await search.fill("teamlead2@");
  await create.getByRole("option").first().click();
  // The team lead runs the group: they can add and remove people.
  await create
    .getByRole("group", { name: /Admins/ })
    .getByRole("button")
    .first()
    .click();
  await search.fill("agent5@");
  await create.getByRole("option").first().click();
  await create.getByRole("checkbox", { name: "Add me as an admin" }).uncheck();
  await create.getByRole("button", { name: "Create" }).click();
  await expect(create).toBeHidden();

  const list = owner.getByRole("region", { name: "Channels and groups" });
  await list.getByRole("button", { name: `Manage ${name}` }).click();
  const manage = owner.getByRole("dialog", { name: name });
  await expect(manage.getByRole("heading", { name: "2 members" })).toBeVisible();
  await manage.getByRole("button", { name: "Done" }).click();

  // The team lead sees the group in their sidebar.
  const lead = await userPage(browser, "teamlead2@acme.test");
  await expect(sidebar(lead).getByRole("link", { name: new RegExp(name) })).toBeVisible();

  // Agents message one person at a time.
  const agent = await userPage(browser, "agent5@acme.test");
  await agent.keyboard.press("Control+k");
  const start = agent.getByRole("dialog", { name: "Start a chat" });
  await expect(start).toContainText("Group chats are started by managers and admins.");
  const people = start.getByRole("textbox", { name: "Search people" });
  await people.fill("agent6@");
  await start.getByRole("option").first().click();
  await people.fill("agent7@");
  await start.getByRole("option").first().click();
  await expect(start.getByRole("option", { selected: true })).toHaveCount(1);
  await expect(start.getByRole("button", { name: "Open chat" })).toBeVisible();
});
