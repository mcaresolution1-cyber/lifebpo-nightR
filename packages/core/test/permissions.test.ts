import { describe, expect, it } from "vitest";
import { canAssignRole, canManageMember, DEFAULT_MATRIX, hasPermission, resolveScope, ROLES } from "../src/permissions";

describe("permission matrix", () => {
  it("defines every role for every permission", () => {
    for (const row of Object.values(DEFAULT_MATRIX)) {
      for (const role of ROLES) expect(row[role]).toBeDefined();
    }
  });

  it("matches the approved defaults", () => {
    expect(hasPermission("AGENT", "channel.create.public")).toBe(false);
    // Agents chat one-to-one and in the channels they are given; managers and admins create groups.
    expect(hasPermission("AGENT", "channel.create.private")).toBe(false);
    expect(hasPermission("AGENT", "group.create")).toBe(false);
    expect(hasPermission("AGENT", "channel.members.add")).toBe(false);
    expect(hasPermission("AGENT", "dm.start")).toBe(true);
    expect(hasPermission("TEAM_LEAD", "channel.create.private")).toBe(true);
    expect(hasPermission("TEAM_LEAD", "group.create")).toBe(true);
    expect(hasPermission("ADMIN", "channel.manage.any")).toBe(true);
    expect(hasPermission("MANAGER", "channel.manage.any")).toBe(false);
    expect(hasPermission("MANAGER", "mention.all")).toBe(false);
    expect(hasPermission("HOD", "mention.all")).toBe(true);
    expect(hasPermission("TEAM_LEAD", "member.invite")).toBe(false);
    expect(hasPermission("GUEST", "dm.start")).toBe(true);
    expect(resolveScope("GUEST", "dm.start")).toBe("assigned");
    expect(resolveScope("HOD", "headcount.view")).toBe("dept");
  });

  it("applies workspace overrides", () => {
    const grants = [{ role: "AGENT" as const, permission: "channel.create.public", allowed: true }];
    expect(hasPermission("AGENT", "channel.create.public", grants)).toBe(true);
    const deny = [{ role: "MANAGER" as const, permission: "member.invite", allowed: false }];
    expect(hasPermission("MANAGER", "member.invite", deny)).toBe(false);
  });

  it("never lets an override lock the owner out", () => {
    const deny = [{ role: "OWNER" as const, permission: "permissions.manage", allowed: false }];
    expect(hasPermission("OWNER", "permissions.manage", deny)).toBe(true);
  });

  it("only assigns roles below the actor's own, never OWNER", () => {
    expect(canAssignRole("OWNER", "ADMIN")).toBe(true);
    expect(canAssignRole("OWNER", "OWNER")).toBe(false);
    expect(canAssignRole("ADMIN", "ADMIN")).toBe(false);
    expect(canAssignRole("ADMIN", "HOD")).toBe(true);
    expect(canAssignRole("MANAGER", "AGENT")).toBe(true);
    expect(canAssignRole("MANAGER", "HOD")).toBe(false);
    expect(canManageMember("ADMIN", "OWNER")).toBe(false);
    expect(canManageMember("OWNER", "ADMIN")).toBe(true);
  });
});
