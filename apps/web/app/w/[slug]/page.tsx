import { can, listMembers, ROLE_LABEL } from "@teamhub/core";
import { prisma } from "@teamhub/db";
import { ArrowRightIcon, type LucideIcon, MailIcon, UsersIcon } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { Card } from "@/components/ui/card";
import { IconTile, type Tone } from "@/components/ui/status-pill";
import { requireActor, requireUser } from "@/lib/session";
import { getT } from "@/lib/i18n/server";
import { Page, PageHeader } from "@/components/ui/page";

export default async function WorkspaceHome({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser();
  const actor = await requireActor(slug);
  // A partner agency's portal opens on its CRM.
  if (actor.agencyId) redirect(`/w/${slug}/crm`);
  const t = await getT();
  const [workspace, members, pendingInvites] = await Promise.all([
    prisma.workspace.findUniqueOrThrow({ where: { id: actor.workspaceId } }),
    listMembers(actor),
    can(actor, "member.invite")
      ? prisma.invite.count({
          where: { workspaceId: actor.workspaceId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        })
      : Promise.resolve(null),
  ]);

  return (
    <Page>
      <PageHeader
        title={t("Welcome, {name}", { name: user.name.split(" ")[0]! })}
        description={`${workspace.name} · ${t("your role: {role}", { role: t(ROLE_LABEL[actor.role]) })}`}
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <HomeCard
          href={`/w/${slug}/people`}
          icon={UsersIcon}
          title={t("People")}
          figure={members.length}
          detail={t("{n} active members", { n: members.length })}
          action={t("Open the directory")}
        />
        {pendingInvites !== null ? (
          <HomeCard
            href={`/w/${slug}/admin/members`}
            icon={MailIcon}
            tone="highlight"
            title={t("Invites")}
            figure={pendingInvites}
            detail={t("{n} pending", { n: pendingInvites })}
            action={t("Manage members and invites")}
          />
        ) : null}
      </div>
    </Page>
  );
}

function HomeCard({
  href,
  icon,
  tone = "primary",
  title,
  figure,
  detail,
  action,
}: {
  href: string;
  icon: LucideIcon;
  tone?: Tone;
  title: string;
  figure: number;
  detail: string;
  action: string;
}) {
  return (
    <Link href={href} className="group rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2">
      <Card interactive className="grid h-full gap-3 p-4 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
          <IconTile icon={icon} tone={tone} />
        </div>
        <p className="text-3xl leading-9 font-semibold tracking-tight">
          <AnimatedNumber value={figure} />
        </p>
        <p className="text-sm text-muted-foreground">{detail}</p>
        <span className="inline-flex items-center gap-1 text-sm font-medium text-primary">
          {action}
          <ArrowRightIcon
            className="size-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none rtl:rotate-180"
            aria-hidden
          />
        </span>
      </Card>
    </Link>
  );
}
