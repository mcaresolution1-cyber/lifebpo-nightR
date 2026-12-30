import type { Metadata } from "next";
import type { ReactNode } from "react";
import { TechShell } from "@/components/tech/tech-shell";
import { requireTechAdmin } from "@/lib/session";

export const metadata: Metadata = { title: { template: "%s · Tech Administration", default: "Tech Administration" } };

/** The Tech Administration panel: 404 for everyone but the Tech Administration account. */
export default async function TechLayout({ children }: { children: ReactNode }) {
  const tech = await requireTechAdmin();
  return (
    <TechShell email={tech.email}>
      <div className="h-full overflow-y-auto">{children}</div>
    </TechShell>
  );
}
