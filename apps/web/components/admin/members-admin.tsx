"use client";

import { MailIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { JOB_TITLES, toJobTitle } from "@teamhub/core/job-titles";
import { canAssignRole, canManageMember, ROLE_LABEL, ROLES } from "@teamhub/core/permissions";
import type { Role } from "@teamhub/db";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import {
  changeRoleAction,
  resetSessionsAction,
  revokeInviteAction,
  setActiveAction,
  setJobTagsAction,
} from "@/app/w/[slug]/actions";
import { UserAvatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { MemberStatePill, RolePill } from "@/components/ui/status";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { NativeSelect } from "@/components/ui/select";

const isJobTitle = (t: string) => toJobTitle(t) === t;

export interface AdminMember {
  userId: string;
  name: string;
  email: string;
  image: string | null;
  role: Role;
  jobTags: string[];
  status: "ACTIVE" | "DEACTIVATED";
}

export interface AdminInvite {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
  invitedBy: string | null;
}

type Result = { ok: true } | { ok: false; error: string };

export function MembersAdmin({
  slug,
  actorId,
  actorRole,
  tech = false,
  canManage,
  members,
  invites,
}: {
  slug: string;
  actorId: string;
  actorRole: Role;
  /** The Tech Administration: may manage everyone and give any role, Super Admin included. */
  tech?: boolean;
  canManage: boolean;
  members: AdminMember[];
  invites: AdminInvite[] | null;
}) {
  const router = useRouter();
  const [, start] = useTransition();

  function run(fn: () => Promise<Result>, success: string) {
    return new Promise<void>((resolve) =>
      start(async () => {
        const res = await fn();
        if (res.ok) {
          toast.success(success);
          router.refresh();
        } else toast.error(res.error);
        resolve();
      }),
    );
  }

  return (
    <div className="grid gap-8">
      {invites ? (
        <section aria-labelledby="pending-invites" className="grid gap-3">
          <h3 id="pending-invites" className="font-semibold">
            Pending invites ({invites.length})
          </h3>
          {invites.length === 0 ? (
            <EmptyState
              compact
              icon={MailIcon}
              title="No pending invites"
              description="Invites you send appear here until they are accepted."
            />
          ) : (
            <ul className="divide-y rounded-lg border">
              {invites.map((inv) => (
                <li key={inv.id} className="flex flex-wrap items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{inv.email}</p>
                    <p className="text-xs text-muted-foreground">
                      {ROLE_LABEL[inv.role]} · expires {new Date(inv.expiresAt).toLocaleDateString()}
                      {inv.invitedBy ? ` · invited by ${inv.invitedBy}` : ""}
                    </p>
                  </div>
                  <ConfirmButton
                    label="Revoke"
                    title={`Revoke invite for ${inv.email}?`}
                    description="The invite link will stop working immediately."
                    confirmLabel="Revoke invite"
                    destructive
                    disabled={!tech && !canAssignRole(actorRole, inv.role)}
                    onConfirm={() => run(() => revokeInviteAction(slug, inv.id), "Invite revoked")}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <section aria-labelledby="members" className="grid gap-3">
        <h3 id="members" className="font-semibold">
          Members ({members.length})
        </h3>
        <ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-card">
          {members.map((m) => {
            const manageable = canManage && m.userId !== actorId && (tech || canManageMember(actorRole, m.role));
            const roleOptions = ROLES.filter((r) => r === m.role || tech || canAssignRole(actorRole, r));
            const tagsEditable = canManage && (m.userId === actorId || manageable);
            return (
              <li
                key={m.userId}
                className="grid gap-3 p-3 transition-colors hover:bg-primary/5 sm:px-4 md:grid-cols-[1fr_auto] md:items-center"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <UserAvatar name={m.name} image={m.image} />
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 truncate text-sm font-medium">
                      {m.name}
                      {m.status === "DEACTIVATED" ? <MemberStatePill active={false} /> : null}
                      {m.userId === actorId ? <Badge variant="outline">You</Badge> : null}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{m.email}</p>
                    {tagsEditable ? (
                      <NativeSelect
                        aria-label={`Job title for ${m.name}`}
                        className="mt-1 h-7 w-40 text-xs"
                        value={
                          m.jobTags.length === 1 && isJobTitle(m.jobTags[0]!) ? m.jobTags[0] : m.jobTags.length ? "__other" : ""
                        }
                        onChange={(e) => {
                          const title = e.target.value;
                          void run(
                            () => setJobTagsAction(slug, m.userId, title ? [title] : []),
                            title ? `${m.name} is now ${title}` : "Job title removed",
                          );
                        }}
                      >
                        <option value="">No job title</option>
                        {JOB_TITLES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                        {m.jobTags.length && !(m.jobTags.length === 1 && isJobTitle(m.jobTags[0]!)) ? (
                          <option value="__other" disabled>
                            {m.jobTags.join(", ")}
                          </option>
                        ) : null}
                      </NativeSelect>
                    ) : (
                      <p className="mt-1 flex flex-wrap items-center gap-1 text-xs">
                        {m.jobTags.map((t) => (
                          <Badge key={t} variant="outline">
                            {t}
                          </Badge>
                        ))}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {manageable ? (
                    <NativeSelect
                      aria-label={`Role for ${m.name}`}
                      className="h-8 w-44"
                      value={m.role}
                      onChange={(e) => {
                        const role = e.target.value as Role;
                        void run(() => changeRoleAction(slug, m.userId, role), `${m.name} is now ${ROLE_LABEL[role]}`);
                      }}
                    >
                      {roleOptions.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABEL[r]}
                        </option>
                      ))}
                    </NativeSelect>
                  ) : (
                    <RolePill role={m.role}>{ROLE_LABEL[m.role]}</RolePill>
                  )}
                  {manageable ? (
                    <>
                      <ConfirmButton
                        label="Sign out everywhere"
                        title={`Sign ${m.name} out everywhere?`}
                        description="All of their sessions end now. They can sign in again with their password."
                        confirmLabel="Sign out"
                        onConfirm={() => run(() => resetSessionsAction(slug, m.userId), "Sessions reset")}
                      />
                      {m.status === "ACTIVE" ? (
                        <ConfirmButton
                          label="Deactivate"
                          title={`Deactivate ${m.name}?`}
                          description="They lose access to this workspace immediately. Their messages and records are kept. You can reactivate them later."
                          confirmLabel="Deactivate"
                          destructive
                          onConfirm={() => run(() => setActiveAction(slug, m.userId, false), `${m.name} deactivated`)}
                        />
                      ) : (
                        <Button
                          size="sm"
                          onClick={() => void run(() => setActiveAction(slug, m.userId, true), `${m.name} reactivated`)}
                        >
                          Reactivate
                        </Button>
                      )}
                    </>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
