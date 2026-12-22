import "server-only";

// Email lives in core so the worker (digests) and the web app (invites, resets) share one implementation.
export { type Mail, mailConfigured, mailReady, sendMail, simpleHtml } from "@teamhub/core";
