"use server";

import { acceptPendingInvites, findUsableInvite } from "@teamhub/core";
import { APIError } from "better-auth/api";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { inviteSignupContext } from "@/lib/invite-context";
import { clientIp, getSession } from "@/lib/session";

const signupSchema = z
  .object({
    token: z.string().min(10).max(200),
    name: z.string().trim().min(2, "Enter your full name.").max(80, "Name is too long."),
    password: z.string().min(10, "Use at least 10 characters.").max(128, "Password is too long."),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: "Passwords do not match.", path: ["confirm"] });

export type SignupState = { error?: string };

export async function signUpWithInvite(_prev: SignupState, formData: FormData): Promise<SignupState> {
  const parsed = signupSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  const { token, name, password } = parsed.data;

  const invite = await findUsableInvite(token);
  if (!invite) return { error: "This invite is no longer valid. Ask for a new one." };

  const requestHeaders = await headers();
  try {
    await inviteSignupContext.run({ inviteEmail: invite.email }, () =>
      auth.api.signUpEmail({ body: { name, email: invite.email, password }, headers: requestHeaders }),
    );
  } catch (e) {
    if (e instanceof APIError) {
      const message = e.body?.message ?? e.message;
      return { error: /exist/i.test(message) ? "An account already exists for this email. Sign in instead." : message };
    }
    throw e;
  }
  redirect(`/w/${invite.workspace.slug}`);
}

/** For a signed-in user whose email matches the invite. */
export async function acceptInviteAsCurrentUser(token: string): Promise<void> {
  const session = await getSession();
  const invite = await findUsableInvite(token);
  if (!session || !invite || session.user.email.toLowerCase() !== invite.email) redirect(`/invite/${token}`);
  await acceptPendingInvites(session.user.id, session.user.email, await clientIp());
  redirect(`/w/${invite.workspace.slug}`);
}
