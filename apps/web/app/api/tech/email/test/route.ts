import { sendPlatformTestEmail } from "@teamhub/core";
import { techRoute } from "@/lib/api";

export const POST = techRoute(async ({ tech, body }) => sendPlatformTestEmail(tech, body));
