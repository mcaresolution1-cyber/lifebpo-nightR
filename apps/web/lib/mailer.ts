import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { env } from "./env";

let transporter: Transporter | null = null;

export function mailConfigured(): boolean {
  return Boolean(env.smtpUrl);
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Sends an email through SMTP_URL (Mailpit in local Docker Compose, your relay in production).
 * Without SMTP_URL the message is not sent: in development it is printed to the server log so links
 * can still be used; in production an error is thrown.
 */
export async function sendMail(mail: Mail): Promise<{ delivered: boolean }> {
  if (!env.smtpUrl) {
    if (process.env.NODE_ENV === "production") throw new Error("SMTP_URL is not configured; cannot send email.");
    console.info(`[mail:dev] SMTP_URL not set, not sending.\nTo: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
    return { delivered: false };
  }
  transporter ??= nodemailer.createTransport(env.smtpUrl);
  await transporter.sendMail({ from: env.mailFrom, ...mail });
  return { delivered: true };
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function simpleHtml(heading: string, body: string, cta?: { label: string; url: string }) {
  return `<!doctype html><html><body style="font-family:system-ui,sans-serif;color:#1f2933;max-width:520px;margin:24px auto">
<h2 style="color:#0f766e">${escape(heading)}</h2><p>${escape(body)}</p>
${cta ? `<p><a href="${escape(cta.url)}" style="background:#0f766e;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">${escape(cta.label)}</a></p><p style="font-size:12px;color:#61707d">Or open: ${escape(cta.url)}</p>` : ""}
</body></html>`;
}
