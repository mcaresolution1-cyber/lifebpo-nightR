import { can, listMembers, ROLE_LABEL } from "@teamhub/core";
import { prisma } from "@teamhub/db";
import { ShieldIcon, UsersIcon } from "lucide-react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor, requireUser } from "@/lib/session";
import { getT } from "@/lib/i18n/server";
import { Page, PageHeader } from "@/components/ui/page";

export default async function WorkspaceHome({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser();
  const actor = await requireActor(slug);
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
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <UsersIcon className="size-4" aria-hidden /> {t("People")}
            </CardTitle>
            <CardDescription>{t("{n} active members", { n: members.length })}</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href={`/w/${slug}/people`} className="text-sm text-primary hover:underline">
              {t("Open the directory")}
            </Link>
          </CardContent>
        </Card>
        {pendingInvites !== null ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldIcon className="size-4" aria-hidden /> {t("Invites")}
              </CardTitle>
              <CardDescription>{t("{n} pending", { n: pendingInvites })}</CardDescription>
            </CardHeader>
            <CardContent>
              <Link href={`/w/${slug}/admin/members`} className="text-sm text-primary hover:underline">
                {t("Manage members and invites")}
              </Link>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </Page>
  );
}
