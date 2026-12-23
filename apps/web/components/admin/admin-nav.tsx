"use client";

import {
  BarChart3Icon,
  BriefcaseIcon,
  ClipboardCheckIcon,
  HashIcon,
  KeyRoundIcon,
  MailIcon,
  HandshakeIcon,
  SendIcon,
  type LucideIcon,
  NetworkIcon,
  PlugIcon,
  ScrollTextIcon,
  ShieldCheckIcon,
  UsersIcon,
  UsersRoundIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { AdminSection } from "@/lib/admin-sections";
import { cn } from "@/lib/utils";

const ICON: Record<string, LucideIcon> = {
  members: UsersIcon,
  teams: NetworkIcon,
  channels: HashIcon,
  headcount: UsersRoundIcon,
  permissions: KeyRoundIcon,
  analytics: BarChart3Icon,
  audit: ScrollTextIcon,
  workflows: ClipboardCheckIcon,
  integrations: PlugIcon,
  security: ShieldCheckIcon,
  crm: BriefcaseIcon,
  email: MailIcon,
  agencies: HandshakeIcon,
  "send-email": SendIcon,
};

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
        const Icon = ICON[s.slug];
        return (
          <Link
            key={s.slug}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm whitespace-nowrap transition-colors",
              active
                ? "border-primary font-semibold text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {Icon ? <Icon className={cn("size-4", active ? "text-primary" : "")} aria-hidden /> : null}
            {s.label}
          </Link>
        );
      })}
    </nav>
  );
}
