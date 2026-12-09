import nodemailer, { type Transporter } from "nodemailer";

let transporter: Transporter | null = null;

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export function mailConfigured(): boolean {
  return Boolean(process.env.SMTP_URL);
}

/**
 * Sends an email through SMTP_URL (Mailpit in local Docker Compose, your relay in production).
 * Without SMTP_URL the message is not sent: in development it is printed to the log so links can still be used;
 * in production an error is thrown.
 */
export async function sendMail(mail: Mail): Promise<{ delivered: boolean }> {
  const url = process.env.SMTP_URL;
  if (!url) {
    if (process.env.NODE_ENV === "production") throw new Error("SMTP_URL is not configured; cannot send email.");
    console.info(`[mail:dev] SMTP_URL not set, not sending.\nTo: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
    return { delivered: false };
  }
  transporter ??= nodemailer.createTransport(url);
  await transporter.sendMail({ from: process.env.MAIL_FROM ?? "TeamHub <no-reply@localhost>", ...mail });
  return { delivered: true };
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function simpleHtml(heading: string, body: string, cta?: { label: string; url: string }) {
  return `<!doctype html><html><body style="font-family:system-ui,sans-serif;color:#1f2933;max-width:520px;margin:24px auto">
<h2 style="color:#0f766e">${escapeHtml(heading)}</h2><p>${escapeHtml(body)}</p>
${cta ? `<p><a href="${escapeHtml(cta.url)}" style="background:#0f766e;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">${escapeHtml(cta.label)}</a></p><p style="font-size:12px;color:#61707d">Or open: ${escapeHtml(cta.url)}</p>` : ""}
</body></html>`;
}
