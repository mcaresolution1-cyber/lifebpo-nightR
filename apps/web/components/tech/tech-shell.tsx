import { ArrowLeftIcon, MailIcon, ServerCogIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { BrandMark } from "@/components/brand";

/** The Tech Administration's frame: its own top bar, never the workspace's chat shell. */
export function TechShell({
  email,
  workspace,
  children,
}: {
  email: string;
  /** Set while working in a workspace's Admin console. */
  workspace?: { name: string; slug: string };
  children: ReactNode;
}) {
  return (
    <div className="flex h-dvh min-h-0 flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-card px-4">
        <Link href="/tech" className="flex items-center gap-2.5" aria-label="Tech Administration home">
          <BrandMark className="size-8" />
          <span className="leading-tight">
            <span className="block text-sm font-semibold">Tech Administration</span>
            <span className="block text-[11px] text-muted-foreground">Nightrr by Life BPO</span>
          </span>
        </Link>
        {workspace ? (
          <div className="ml-2 flex min-w-0 items-center gap-2 border-l pl-4 text-sm">
            <Link href="/tech" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
              <ArrowLeftIcon className="size-4" /> All workspaces
            </Link>
            <span className="text-muted-foreground">/</span>
            <span className="truncate font-medium" data-testid="tech-workspace-name">
              {workspace.name}
            </span>
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
              Admin console
            </span>
          </div>
        ) : (
          <nav className="ml-2 flex items-center gap-1 border-l pl-4 text-sm" aria-label="Tech Administration">
            <Link href="/tech" className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 hover:bg-muted">
              <ServerCogIcon className="size-4" /> Workspaces
            </Link>
            <Link href="/tech/email" className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 hover:bg-muted">
              <MailIcon className="size-4" /> Email server
            </Link>
          </nav>
        )}
        <div className="ml-auto flex items-center gap-3">
          <span className="hidden text-xs text-muted-foreground sm:inline">{email}</span>
          <SignOutButton variant="ghost" />
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
    </div>
  );
}
