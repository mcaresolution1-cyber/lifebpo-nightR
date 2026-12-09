import { describe, expect, it } from "vitest";
import { dayLabel, shortTime } from "./format";

describe("time labels", () => {
  const now = new Date("2026-03-12T15:00:00");
  it("labels today and yesterday", () => {
    expect(dayLabel("2026-03-12T09:00:00", now)).toBe("Today");
    expect(dayLabel("2026-03-11T23:00:00", now)).toBe("Yesterday");
    expect(shortTime("2026-03-11T23:00:00", now)).toBe("Yesterday");
  });
  it("uses a date for older messages", () => {
    expect(shortTime("2026-01-02T10:00:00", now)).toMatch(/2|Jan/);
  });
});
