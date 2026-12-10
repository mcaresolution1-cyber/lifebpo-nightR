import { crmReauthWait, forbidden, invalid, recordCrmReauthFailure, resetCrmPin } from "@teamhub/core";
import { headers } from "next/headers";
import { asObject, workspaceRoute } from "@/lib/api";
import { auth } from "@/lib/auth";
import { hasAccountPassword, isRecentSignIn } from "@/lib/crm";

/**
 * { password?, pin }: sets a new CRM PIN after the person proves it is them with their normal account sign-in:
 * their account password, or (for people who sign in with Google) a sign-in in the last few minutes.
 */
export const POST = workspaceRoute(async ({ actor, body, sessionId }) => {
  const wait = await crmReauthWait(actor);
  if (wait) throw forbidden(`Too many wrong passwords. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`);
  const b = asObject(body);
  const h = await headers();
  if (await hasAccountPassword(actor.userId)) {
    const password = typeof b.password === "string" ? b.password : "";
    if (!password) throw invalid("Enter your account password.");
    const ok = await auth.api
      .verifyPassword({ body: { password }, headers: h })
      .then((r) => r.status)
      .catch(() => false);
    if (!ok) {
      await recordCrmReauthFailure(actor);
      throw invalid("That account password is not right.");
    }
    await resetCrmPin(actor, sessionId, { pin: b.pin }, "password");
    return { ok: true };
  }
  const session = await auth.api.getSession({ headers: h });
  if (!session || !isRecentSignIn(session.session.createdAt)) throw forbidden("REAUTH_REQUIRED");
  await resetCrmPin(actor, sessionId, { pin: b.pin }, "recent_sign_in");
  return { ok: true };
});
