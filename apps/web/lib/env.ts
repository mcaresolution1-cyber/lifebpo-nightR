import "server-only";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}. See .env.example.`);
  return value;
}

export const env = {
  get appUrl() {
    return process.env.APP_URL ?? process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
  },
  /**
   * Browser origins allowed to sign in and write: the app's own, plus TRUSTED_ORIGINS (comma-separated; a "*"
   * stands for one part of a host name, e.g. https://*.app.github.dev). Leave TRUSTED_ORIGINS empty in production.
   */
  get trustedOrigins(): string[] {
    const extra = (process.env.TRUSTED_ORIGINS ?? "")
      .split(",")
      .map((o) => o.trim().replace(/\/+$/, ""))
      .filter(Boolean);
    return [new URL(this.appUrl).origin, ...extra];
  },
  get appName() {
    return process.env.NEXT_PUBLIC_APP_NAME ?? "TeamHub";
  },
  get authSecret() {
    return required("BETTER_AUTH_SECRET");
  },
  get googleClientId() {
    return process.env.GOOGLE_CLIENT_ID || undefined;
  },
  get googleClientSecret() {
    return process.env.GOOGLE_CLIENT_SECRET || undefined;
  },
  get googleEnabled() {
    return Boolean(this.googleClientId && this.googleClientSecret);
  },
  get smtpUrl() {
    return process.env.SMTP_URL || undefined;
  },
  get mailFrom() {
    return process.env.MAIL_FROM ?? "TeamHub <no-reply@localhost>";
  },
};

/** True when a browser Origin header is one of env.trustedOrigins ("*" matches one host-name label). */
export function isTrustedOrigin(origin: string, patterns = env.trustedOrigins): boolean {
  return patterns.some((p) => {
    if (!p.includes("*")) return p === origin;
    const re = new RegExp(
      `^${p
        .split("*")
        .map((part) => part.replace(/[.+?^${}()|[\]\\/]/g, "\\$&"))
        .join("[a-z0-9-]+")}$`,
      "i",
    );
    return re.test(origin);
  });
}
