import { describe, expect, it } from "vitest";
import { initials } from "./utils";

describe("initials", () => {
  it("uses first and last name", () => {
    expect(initials("Ayesha Khan")).toBe("AK");
    expect(initials("  muhammad  ali  raza ")).toBe("MR");
    expect(initials("Sana")).toBe("S");
    expect(initials("")).toBe("?");
  });
});
