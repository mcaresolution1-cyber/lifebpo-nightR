import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { sidebar, userPage } from "./helpers";

test("an admin connects a bot: webhook, bot API and a slash command answered by its server", async ({ browser, request }) => {
  const suffix = Date.now().toString(36);
  const seen: { type: string; text?: string }[] = [];
  // Stands in for the other system: answers slash commands into the channel.
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      const payload = JSON.parse(body) as { type: string; text?: string };
      seen.push(payload);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify(payload.type === "command" ? { text: `Ticket opened: ${payload.text}`, visibility: "channel" } : {}),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const hookUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/teamhub`;

  try {
    const owner = await userPage(browser, "owner1@acme.test");
    await owner.goto("/w/demo/admin/integrations");
    const name = `Ticket desk ${suffix}`;
    await owner.getByLabel("New bot").fill(name);
    await owner.getByRole("button", { name: "Add bot" }).click();
    const token = await owner.getByRole("textbox", { name: `API token for ${name}` }).inputValue();
    expect(token).toMatch(/^thb_/);
    await owner.getByRole("button", { name: "I have copied it" }).click();

    const card = owner.getByRole("region", { name, exact: true });
    await card.getByLabel(/^Outgoing URL/).fill(hookUrl);
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await expect(owner.getByText("Saved.")).toBeVisible();
    await card.getByRole("checkbox", { name: /general/ }).check();
    await card.getByRole("button", { name: "Save channels" }).click();
    await expect(owner.getByText("Channels saved.")).toBeVisible();

    await card.getByLabel(`Channel for a new ${name} webhook`).selectOption({ label: "general" });
    await card.getByRole("button", { name: "Add webhook" }).click();
    const webhook = await owner.getByRole("textbox", { name: "Webhook URL" }).inputValue();
    await owner.getByRole("button", { name: "I have copied it" }).click();

    const command = `tk${suffix}`;
    await card.getByLabel("Command", { exact: true }).fill(`/${command}`);
    await card.getByLabel("What it does", { exact: true }).fill("Open an IT ticket");
    await card.getByRole("button", { name: "Add command" }).click();
    await expect(card.getByText(`/${command}`)).toBeVisible();

    // Incoming webhook and bot API, as another system would call them.
    expect((await request.post(webhook, { data: { text: `Dialer queue is long ${suffix}` } })).status()).toBe(200);
    expect((await request.post(webhook, { data: { nope: 1 } })).status()).toBe(400);
    const auth = { Authorization: `Bearer ${token}` };
    expect((await request.get("/api/bot/v1/me", { headers: { Authorization: "Bearer thb_wrong" } })).status()).toBe(401);
    const convs = (await (await request.get("/api/bot/v1/conversations", { headers: auth })).json()) as {
      conversations: { id: string; name: string }[];
    };
    const general = convs.conversations.find((c) => c.name === "general")!;
    const posted = await request.post(`/api/bot/v1/conversations/${general.id}/messages`, {
      headers: auth,
      data: { text: `Shift report posted ${suffix}` },
    });
    expect(posted.status()).toBe(200);

    await sidebar(owner)
      .getByRole("link", { name: /^general/ })
      .click();
    const log = owner.getByRole("log");
    await expect(log.getByText(`Dialer queue is long ${suffix}`)).toBeVisible();
    await expect(log.getByText(`Shift report posted ${suffix}`)).toBeVisible();
    await expect(log.getByText("Bot", { exact: true }).first()).toBeVisible();

    // Slash commands: suggestions, a custom one answered in the channel, and a private built-in answer.
    const box = owner.getByRole("textbox", { name: /^Message / });
    await box.fill(`/${command.slice(0, 4)}`);
    await expect(owner.getByRole("listbox", { name: "Commands" }).getByText(`/${command}`)).toBeVisible();
    await box.fill(`/${command} headset crackles`);
    await box.press("Enter");
    await expect(log.getByText("Ticket opened: headset crackles")).toBeVisible();
    expect(seen.some((p) => p.type === "command" && p.text === "headset crackles")).toBe(true);

    await box.fill("/help");
    await box.press("Enter");
    const note = owner.getByRole("status").filter({ hasText: "Only you can see this" });
    await expect(note).toContainText("/todo");
    await expect(box).toHaveText("");
  } finally {
    server.close();
  }
});
