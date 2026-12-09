import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { isTrustedOrigin } = await import("./env");

describe("isTrustedOrigin", () => {
  const patterns = ["https://chat.acme.test", "https://*.app.github.dev", "http://localhost:3000"];

  it("accepts the app's own origin and listed ones", () => {
    expect(isTrustedOrigin("https://chat.acme.test", patterns)).toBe(true);
    expect(isTrustedOrigin("http://localhost:3000", patterns)).toBe(true);
    expect(isTrustedOrigin("https://my-codespace-x7q9-3000.app.github.dev", patterns)).toBe(true);
  });

  it("refuses other sites, look-alikes and other ports", () => {
    expect(isTrustedOrigin("https://evil.example", patterns)).toBe(false);
    expect(isTrustedOrigin("https://app.github.dev.evil.example", patterns)).toBe(false);
    expect(isTrustedOrigin("https://a.b.app.github.dev", patterns)).toBe(false);
    expect(isTrustedOrigin("http://localhost:3001", patterns)).toBe(false);
    expect(isTrustedOrigin("http://chat.acme.test", patterns)).toBe(false);
  });

  it("uses only the app URL by default", () => {
    vi.stubEnv("APP_URL", "https://chat.acme.test/");
    vi.stubEnv("TRUSTED_ORIGINS", "");
    expect(isTrustedOrigin("https://chat.acme.test")).toBe(true);
    expect(isTrustedOrigin("https://x-3000.app.github.dev")).toBe(false);
    vi.unstubAllEnvs();
  });
});
