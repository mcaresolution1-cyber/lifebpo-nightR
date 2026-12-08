"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { AdminSection } from "@/lib/admin-sections";
import { cn } from "@/lib/utils";

export function AdminNav({ slug, sections }: { slug: string; sections: AdminSection[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Admin console" className="flex shrink-0 gap-1 overflow-x-auto border-b px-4 py-2">
      {sections.map((s) => {
        const href = `/w/${slug}/admin/${s.slug}`;
        const active = pathname.startsWith(href);
        return (
          <Link
            key={s.slug}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-md px-3 py-1.5 text-sm whitespace-nowrap hover:bg-accent",
              active ? "bg-secondary font-medium" : "text-muted-foreground",
            )}
          >
            {s.label}
          </Link>
        );
      })}
    </nav>
  );
}
