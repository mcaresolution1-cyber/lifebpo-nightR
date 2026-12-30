import "server-only";
import { acceptPendingInvites, hasPendingInviteFor, isAllowedEmail, normalizeEmail } from "@teamhub/core";
import { prisma } from "@teamhub/db";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { env } from "./env";
import { inviteSignupContext } from "./invite-context";
import { sendMail, simpleHtml } from "./mailer";

const NOT_COMPANY = "Use your company email address to sign in.";

function isSocialCallback(path: string | undefined): boolean {
  return Boolean(path?.startsWith("/callback"));
}

export const auth = betterAuth({
  appName: env.appName,
  baseURL: env.appUrl,
  secret: env.authSecret,
  trustedOrigins: env.trustedOrigins,
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  user: {
    additionalFields: {
      locale: { type: "string", required: false, defaultValue: "en", input: false },
      timezone: { type: "string", required: false, defaultValue: "Asia/Karachi", input: false },
      isActive: { type: "boolean", required: false, defaultValue: true, input: false },
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 14, // 14 days
    updateAge: 60 * 60 * 24, // refresh daily while active
    // No cookie cache: every request checks the database, so deactivation and session resets apply at once.
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 100,
    customRules: { "/sign-in/email": { window: 60, max: Number(process.env.AUTH_SIGNIN_RATE_LIMIT) || 10 } },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      const { delivered } = await sendMail(
        {
          to: user.email,
          subject: `Reset your ${env.appName} password`,
          text: `Someone asked to reset the password for ${user.email}. If it was you, open this link within an hour:\n\n${url}\n\nIf not, ignore this email.`,
          html: simpleHtml("Reset your password", "Open the link below within an hour to choose a new password.", {
            label: "Reset password",
            url,
          }),
        },
        { kind: "reset", toUserId: user.id },
      );
      // In development the link is printed to the server log instead.
      if (!delivered && process.env.NODE_ENV === "production") {
        throw new APIError("SERVICE_UNAVAILABLE", { message: "Email is not set up. Ask your admin to reset your password." });
      }
    },
  },
  socialProviders: env.googleEnabled
    ? {
        google: {
          clientId: env.googleClientId as string,
          clientSecret: env.googleClientSecret as string,
          prompt: "select_account",
        },
      }
    : {},
  databaseHooks: {
    user: {
      create: {
        before: async (user, ctx) => {
          const email = normalizeEmail(user.email);
          if (!(await isAllowedEmail(email))) throw new APIError("FORBIDDEN", { message: NOT_COMPANY });

          const invite = inviteSignupContext.getStore();
          if (invite) {
            if (normalizeEmail(invite.inviteEmail) !== email) {
              throw new APIError("FORBIDDEN", { message: "This invite was sent to a different email address." });
            }
            // The invite link was delivered to this mailbox, which proves ownership.
            return { data: { ...user, email, emailVerified: true } };
          }
          // Google proves mailbox ownership; still require an invite for the address.
          if (isSocialCallback(ctx?.path) && user.emailVerified && (await hasPendingInviteFor(email))) {
            return { data: { ...user, email } };
          }
          throw new APIError("FORBIDDEN", {
            message: "Nightrr is invite-only. Ask your manager or admin for an invite.",
          });
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          const user = await prisma.user.findUnique({
            where: { id: session.userId },
            select: { email: true, isActive: true, isBot: true, isTechAdmin: true },
          });
          if (!user || !user.isActive || user.isBot) throw new APIError("FORBIDDEN", { message: "This account is disabled." });
          // The Tech Administration signs in with its own address whatever ALLOWED_EMAIL_DOMAINS says.
          if (!user.isTechAdmin && !(await isAllowedEmail(user.email))) throw new APIError("FORBIDDEN", { message: NOT_COMPANY });
        },
        after: async (session) => {
          const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { email: true } });
          if (user) await acceptPendingInvites(session.userId, user.email, session.ipAddress);
        },
      },
    },
  },
  plugins: [nextCookies()],
});

export type AuthSession = typeof auth.$Infer.Session;
