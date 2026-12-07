import { describe, expect, it } from "vitest";
import { isCompanyEmail, normalizeEmail, parseAllowedDomains } from "../src/email-policy";

describe("company email policy", () => {
  const domains = parseAllowedDomains(" Acme.test, @acme-bpo.test ,, ");

  it("parses the domain list", () => {
    expect(domains).toEqual(["acme.test", "acme-bpo.test"]);
  });

  it("accepts company addresses case-insensitively", () => {
    expect(isCompanyEmail("Ali.Khan@ACME.test", domains)).toBe(true);
    expect(isCompanyEmail("  sara@acme-bpo.test ", domains)).toBe(true);
    expect(normalizeEmail("  A@B.C ")).toBe("a@b.c");
  });

  it("rejects other and look-alike domains", () => {
    expect(isCompanyEmail("someone@gmail.com", domains)).toBe(false);
    expect(isCompanyEmail("x@sub.acme.test", domains)).toBe(false);
    expect(isCompanyEmail("x@acme.test.evil.com", domains)).toBe(false);
    expect(isCompanyEmail("x@evilacme.test", domains)).toBe(false);
    expect(isCompanyEmail("a@b@acme.test", domains)).toBe(false);
    expect(isCompanyEmail("@acme.test", domains)).toBe(false);
    expect(isCompanyEmail("acme.test", domains)).toBe(false);
  });

  it("rejects everything when no domain is configured", () => {
    expect(isCompanyEmail("a@acme.test", [])).toBe(false);
  });
});
