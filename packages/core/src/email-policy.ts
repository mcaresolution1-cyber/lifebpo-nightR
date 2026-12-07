/**
 * Company email policy: only addresses on the configured domains may sign up or sign in.
 * Configure with ALLOWED_EMAIL_DOMAINS, a comma-separated list such as "lifebpo.com,lifebpo.pk".
 */

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function parseAllowedDomains(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter((d) => d.length > 0);
}

export function getAllowedDomains(): string[] {
  const domains = parseAllowedDomains(process.env.ALLOWED_EMAIL_DOMAINS);
  if (domains.length === 0) {
    throw new Error("ALLOWED_EMAIL_DOMAINS is not set. Set it to your company email domain(s), e.g. 'example.com'.");
  }
  return domains;
}

/** Exact domain match only: "user@sub.example.com" does not match "example.com". */
export function isCompanyEmail(email: string, domains: string[] = getAllowedDomains()): boolean {
  const normalized = normalizeEmail(email);
  const at = normalized.lastIndexOf("@");
  if (at <= 0 || at === normalized.length - 1) return false;
  if (normalized.indexOf("@") !== at) return false;
  const domain = normalized.slice(at + 1);
  return domains.includes(domain);
}
