import type { ReactNode } from "react";
import { AdminNav } from "@/components/admin/admin-nav";
import { adminSections } from "@/lib/admin-sections";
import { requireActor } from "@/lib/session";

export default async function AdminLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const sections = adminSections(await requireActor(slug));
  return (
    <div className="flex h-full min-h-0 flex-col">
      {sections.length ? <AdminNav slug={slug} sections={sections} /> : null}
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}
