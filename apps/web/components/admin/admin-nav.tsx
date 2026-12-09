"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { AdminSection } from "@/lib/admin-sections";
import { cn } from "@/lib/utils";

export function AdminNav({ slug, sections }: { slug: string; sections: AdminSection[] }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Admin console"
      className="flex shrink-0 gap-1 overflow-x-auto border-b px-2 [scrollbar-width:none] sm:px-4 lg:px-6"
    >
      {sections.map((s) => {
        const href = `/w/${slug}/admin/${s.slug}`;
        const active = pathname.startsWith(href);
        return (
          <Link
            key={s.slug}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px shrink-0 border-b-2 px-3 py-3 text-sm whitespace-nowrap transition-colors",
              active
                ? "border-primary font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {s.label}
          </Link>
        );
      })}
    </nav>
  );
}
