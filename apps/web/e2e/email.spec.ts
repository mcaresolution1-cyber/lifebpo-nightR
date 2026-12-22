import { expect, test } from "@playwright/test";
import { signIn, userPage } from "./helpers";
import { decode, smtpSink, subjectOf } from "./smtp-sink";

test("admins set the mail server; invites, password resets and HR emails are delivered through it", async ({ browser }) => {
  test.setTimeout(120_000);
  const { server, inbox } = await smtpSink(2525);
  const mailTo = (address: string) => inbox.filter((m) => m.to.includes(address));
  try {
    const owner = await userPage(browser, "owner1@acme.test");
    await owner.goto("/w/demo/admin/email");
    await expect(owner.getByText("Email is not set up", { exact: true })).toBeVisible();

    // The mail server: a preset fills host and port; the sink is a plain internal relay.
    await owner.getByLabel("Provider").selectOption("Google Workspace / Gmail");
    await expect(owner.getByLabel("SMTP host")).toHaveValue("smtp.gmail.com");
    await expect(owner.getByText("app password")).toBeVisible();
    await owner.getByLabel("SMTP host").fill("127.0.0.1");
    await owner.getByLabel("Port").fill("2525");
    await owner.getByLabel("Encryption").selectOption("none");
    await owner.getByLabel("Sender name").fill("Demo HR");
    await owner.getByLabel("Sender address").fill("hr@acme.test");
    await owner.getByRole("button", { name: "Save mail server" }).click();
    await expect(owner.getByText("Using this workspace's mail server")).toBeVisible();

    // A test email goes out and the log shows it.
    await owner.getByRole("button", { name: "Send test email" }).click();
    await expect(owner.getByRole("status").filter({ hasText: "Sent to owner1@acme.test" })).toBeVisible();
    await expect.poll(() => mailTo("owner1@acme.test").length).toBe(1);
    const testMail = mailTo("owner1@acme.test")[0]!.raw;
    expect(testMail).toMatch(/^From: "?Demo HR"? <hr@acme\.test>\r?$/m);
    expect(subjectOf(testMail)).toBe("Test email from Demo Contact Center");
    await expect(owner.getByTestId("email-log")).toContainText("Test");

    // Invites are emailed.
    await owner.goto("/w/demo/admin/members");
    await owner.getByRole("button", { name: "Invite people" }).click();
    const dialog = owner.getByRole("dialog");
    await dialog.getByLabel("Company email").fill("mailed.hire@acme.test");
    await dialog.getByRole("button", { name: "Send invite" }).click();
    await expect(dialog.getByRole("textbox", { name: "Invite link" })).toBeVisible();
    await expect.poll(() => mailTo("mailed.hire@acme.test").length).toBe(1);
    expect(decode(mailTo("mailed.hire@acme.test")[0]!.raw)).toMatch(/\/invite\/[A-Za-z0-9_-]+/);

    // Password reset: the emailed link works.
    const ctx = await browser.newContext();
    const guest = await ctx.newPage();
    await guest.goto("/forgot-password");
    await guest.getByLabel("Company email").fill("agent14@acme.test");
    await guest.getByRole("button", { name: "Send reset link" }).click();
    await expect.poll(() => mailTo("agent14@acme.test").length).toBe(1);
    const reset = decode(mailTo("agent14@acme.test")[0]!.raw);
    expect(subjectOf(reset)).toMatch(/Reset your .* password/);
    const url = /(http:\/\/localhost:3100\/\S*reset-password\S*)/.exec(reset)?.[1];
    expect(url).toBeTruthy();
    await guest.goto(url!);
    await guest.getByLabel("New password", { exact: true }).fill("Brand-New-Password-77");
    await guest.getByLabel("Confirm password").fill("Brand-New-Password-77");
    await guest.getByRole("button", { name: "Set new password" }).click();
    await expect(guest.getByText("Password changed.")).toBeVisible();
    await signIn(guest, "agent14@acme.test", "Brand-New-Password-77");
    await expect(guest).toHaveURL(/\/w\/demo/);
    await ctx.close();

    // HR writes to one person; the worker sends it.
    const hr = await userPage(browser, "hr1@acme.test");
    await hr.goto("/w/demo/admin/send-email");
    await hr.getByLabel("Search people and teams").fill("agent17@");
    await hr.getByRole("checkbox", { name: /agent17@acme\.test/ }).check();
    await expect(hr.getByTestId("hr-recipient-count")).toHaveText("Goes to 1 person");
    await hr.getByLabel("Subject").fill("Your schedule next week");
    await hr.getByLabel("Message").fill("You are on the morning shift next week.\n\nThanks.");
    await hr.getByRole("button", { name: "Send" }).click();
    await hr.getByRole("dialog").getByRole("button", { name: "Send" }).click();
    await expect.poll(() => mailTo("agent17@acme.test").length, { timeout: 40_000 }).toBe(1);
    const hrMail = decode(mailTo("agent17@acme.test")[0]!.raw);
    expect(subjectOf(hrMail)).toBe("Your schedule next week");
    expect(hrMail).toContain("You are on the morning shift next week.");
    await hr.reload();
    await expect(hr.getByTestId("hr-email-history")).toContainText("1/1 sent");

    // HR cannot open the mail server settings; agents cannot send HR email.
    expect((await hr.goto("/w/demo/admin/email"))?.status()).toBe(404);
    const agent = await userPage(browser, "agent24@acme.test");
    expect((await agent.goto("/w/demo/admin/send-email"))?.status()).toBe(404);
    expect(
      (await agent.request.post("/api/w/demo/hr-email", { data: { everyone: true, subject: "x", body: "y" } })).status(),
    ).toBe(403);

    // Removing the mail server stops email again.
    await owner.goto("/w/demo/admin/email");
    await owner.getByRole("button", { name: "Remove" }).click();
    await owner.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(owner.getByText("Email is not set up", { exact: true })).toBeVisible();
  } finally {
    server.close();
  }
});
