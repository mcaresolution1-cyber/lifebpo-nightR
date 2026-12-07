import { describe, expect, it } from "vitest";
import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it("keeps same-origin paths", () => {
    expect(safeNext("/w/demo")).toBe("/w/demo");
    expect(safeNext("/w/demo?x=1")).toBe("/w/demo?x=1");
  });
  it("rejects open redirects", () => {
    expect(safeNext("https://evil.example")).toBe("/");
    expect(safeNext("//evil.example")).toBe("/");
    expect(safeNext("/\\evil.example")).toBe("/");
    expect(safeNext(undefined, "/home")).toBe("/home");
  });
});
