import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Carries a validated invite through Better Auth's sign-up call so the user-creation hook can
 * confirm the account is being created from a real invite link (not the public endpoint).
 */
export const inviteSignupContext = new AsyncLocalStorage<{ inviteEmail: string }>();
