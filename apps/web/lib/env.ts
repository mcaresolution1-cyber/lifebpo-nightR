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
