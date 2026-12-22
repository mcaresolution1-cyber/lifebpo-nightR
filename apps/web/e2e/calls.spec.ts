import { expect, test } from "@playwright/test";
import { openDm, userPage } from "./helpers";

const withCalls = !!process.env.E2E_LIVEKIT_URL;

test("without a call server the call buttons are hidden", async ({ browser }) => {
  test.skip(withCalls, "a call server is configured");
  const pa = await userPage(browser, "agent20@acme.test");
  await openDm(pa, "agent21@");
  await expect(pa.getByRole("textbox", { name: /^Message / })).toBeVisible();
  await expect(pa.getByRole("button", { name: "Start voice call" })).toHaveCount(0);
});

test("calls: ring, accept, see each other, hang up", async ({ browser }) => {
  test.skip(!withCalls, "set E2E_LIVEKIT_URL to a LiveKit dev server to run call tests");
  const pa = await userPage(browser, "agent20@acme.test");
  const pb = await userPage(browser, "agent21@acme.test");
  await openDm(pa, "agent21@");

  // A calls B: B's screen rings.
  await pa.getByRole("button", { name: "Start video call" }).click();
  const windowA = pa.getByTestId("call-window");
  await expect(windowA).toBeVisible();
  const ring = pb.getByTestId("incoming-call");
  await expect(ring).toBeVisible();
  await expect(ring).toContainText("Incoming video call");

  // B answers: both are in the media room and see each other's tiles.
  await ring.getByRole("button", { name: "Accept" }).click();
  await expect(ring).toBeHidden();
  const windowB = pb.getByTestId("call-window");
  await expect(windowB).toBeVisible();
  await expect(windowA.locator(".lk-participant-tile")).toHaveCount(2, { timeout: 20_000 });
  await expect(windowB.locator(".lk-participant-tile")).toHaveCount(2, { timeout: 20_000 });

  // The timeline shows the call as going on; minimizing keeps it connected.
  await expect(pa.getByTestId("call-message").last()).toContainText("In progress");
  await windowA.getByRole("button", { name: "Minimize call" }).click();
  await expect(windowA.getByTestId("mini-player")).toBeVisible();
  await expect(windowA.getByRole("button", { name: "Leave call" })).toBeVisible();

  // Both hang up: the call ends and its card shows how long it lasted.
  await windowA.getByRole("button", { name: "Leave call" }).click();
  await expect(windowA).toBeHidden();
  await openDm(pa, "agent21@");
  await expect(pa.getByTestId("active-call-banner")).toBeVisible();
  await windowB.getByRole("button", { name: /Leave/ }).click();
  await expect(windowB).toBeHidden();
  await expect(pa.getByTestId("active-call-banner")).toBeHidden();
  await expect(pa.getByTestId("call-message").last()).toContainText(/Video call.*\d+:\d\d/);
});

test("calls: declining a direct call ends it as missed", async ({ browser }) => {
  test.skip(!withCalls, "set E2E_LIVEKIT_URL to a LiveKit dev server to run call tests");
  const pa = await userPage(browser, "agent22@acme.test");
  const pb = await userPage(browser, "agent23@acme.test");
  await openDm(pa, "agent23@");
  await openDm(pb, "agent22@");

  await pa.getByRole("button", { name: "Start voice call" }).click();
  await expect(pa.getByTestId("call-window")).toBeVisible();
  await pb.getByTestId("incoming-call").getByRole("button", { name: "Decline" }).click();
  await expect(pa.getByText("declined the call")).toBeVisible();
  await expect(pa.getByTestId("call-window")).toBeHidden();
  await expect(pb.getByTestId("call-message").last()).toContainText("Missed voice call");
  await expect(pa.getByTestId("call-message").last()).toContainText("No answer");
});

test("calls: raise hand, host tools, reactions and the mini player", async ({ browser }) => {
  test.skip(!withCalls, "set E2E_LIVEKIT_URL to a LiveKit dev server to run call tests");
  const pa = await userPage(browser, "agent22@acme.test");
  const pb = await userPage(browser, "agent23@acme.test");
  await openDm(pa, "agent23@");
  await pa.getByRole("button", { name: "Start video call" }).click();
  await pb.getByTestId("incoming-call").getByRole("button", { name: "Accept" }).click();
  const windowA = pa.getByTestId("call-window");
  const windowB = pb.getByTestId("call-window");
  await expect(windowA.locator(".lk-participant-tile")).toHaveCount(2, { timeout: 20_000 });
  await expect(windowB.locator(".lk-participant-tile")).toHaveCount(2, { timeout: 20_000 });

  // B raises a hand: A (who started the call, so is its host) is told and sees it on B's tile.
  await windowB.getByRole("button", { name: "Raise hand", exact: true }).click();
  await expect(windowB.getByRole("button", { name: "Lower hand", exact: true })).toBeVisible();
  await expect(pa.getByText("raised their hand")).toBeVisible();
  await expect(windowA.getByTestId("hands-count")).toHaveText(/1 raised/);
  await expect(windowA.locator('[data-testid="call-tile"][data-hand="true"]')).toHaveCount(1);

  // The host lowers every hand and mutes everyone else; B sees both.
  await windowA.getByRole("button", { name: /^People/ }).click();
  const panel = windowA.getByTestId("people-panel");
  await expect(panel.getByTestId("person-row")).toHaveCount(2);
  await panel.getByRole("button", { name: "Lower all hands" }).click();
  await expect(windowB.getByRole("button", { name: "Raise hand", exact: true })).toBeVisible();
  await expect(windowA.getByTestId("hands-count")).toHaveCount(0);
  await panel.getByRole("button", { name: "Mute everyone" }).click();
  await expect(pb.getByText("muted your microphone")).toBeVisible();
  // B is not a host: no host tools for them.
  await windowB.getByRole("button", { name: /^People/ }).click();
  await expect(windowB.getByTestId("people-panel")).toBeVisible();
  await expect(windowB.getByRole("button", { name: "Mute everyone" })).toHaveCount(0);

  // Reactions reach the other side with the sender's name.
  await windowB.getByRole("button", { name: "Send a reaction" }).click();
  await windowB.getByRole("menuitem", { name: "React with 👏" }).click();
  await expect(windowA.locator(".call-float", { hasText: "👏" })).toBeVisible();

  // Minimize to a small player that can be dragged around, then expand again.
  await windowA.getByRole("button", { name: "Minimize call" }).click();
  const mini = windowA.getByTestId("mini-player");
  await expect(mini).toBeVisible();
  const before = (await windowA.boundingBox())!;
  const handle = mini.getByTitle("Drag to move");
  const h = (await handle.boundingBox())!;
  await pa.mouse.move(h.x + 10, h.y + h.height / 2);
  await pa.mouse.down();
  await pa.mouse.move(h.x - 300, h.y - 200, { steps: 8 });
  await pa.mouse.up();
  const after = (await windowA.boundingBox())!;
  expect(after.x).toBeLessThan(before.x - 200);
  // Raising a hand works from the mini player too.
  await mini.getByRole("button", { name: "Raise hand" }).click();
  await expect(windowB.getByTestId("hands-count")).toHaveText(/1 raised/);
  await mini.getByRole("button", { name: "Expand call" }).first().click();
  await expect(windowA.getByRole("toolbar", { name: "Call controls" })).toBeVisible();

  await windowA.getByRole("button", { name: "Leave call" }).click();
  await windowB.getByRole("button", { name: "Leave call" }).click();
  await expect(windowB).toBeHidden();
});
