"use client";

import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";
import { CheckIcon, ArchiveIcon, ArchiveRestoreIcon, LogOutIcon, PinIcon, PinOffIcon, UserPlusIcon, XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type { ShellMember } from "@/components/shell/types";
import { UserAvatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/chat/api-client";
import { useConversationActions, useMembers } from "@/lib/chat/hooks";
import { keys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/realtime-provider";
import { COLOR_STYLE, COLORS, conversationColor, ICON_STYLE, ICONS } from "@/lib/chat/appearance";
import { cn } from "@/lib/utils";
import { PeoplePicker } from "./people-picker";
import { PresenceDot } from "./presence-dot";
import { StatusBadge } from "./custom-status";
import { ROLE_LABEL } from "@teamhub/core/permissions";
import type { Role } from "@teamhub/db";
import { RoleTag } from "@/components/ui/status";

function MemberRole({ role }: { role?: Role }) {
  return role ? (
    <RoleTag role={role} className="shrink-0">
      {ROLE_LABEL[role]}
    </RoleTag>
  ) : null;
}

export function AddMembersDialog({
  conversation,
  members,
  open,
  onOpenChange,
}: {
  conversation: ConversationSummaryDTO;
  members: ShellMember[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { data: current = [] } = useMembers(conversation.id, open);
  const actions = useConversationActions(conversation.id);
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setSelected([]);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add people to {conversation.name}</DialogTitle>
          <DialogDescription>They will see the channel&apos;s history.</DialogDescription>
        </DialogHeader>
        <PeoplePicker
          members={members}
          selected={selected}
          onChange={setSelected}
          exclude={current.map((m) => m.userId)}
          autoFocus
        />
        <DialogFooter>
          <Button
            disabled={!selected.length || pending}
            onClick={async () => {
              setPending(true);
              try {
                await actions.addMembers(selected);
                toast.success(`Added ${selected.length} ${selected.length === 1 ? "person" : "people"}`);
                onOpenChange(false);
                setSelected([]);
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Could not add people.");
              } finally {
                setPending(false);
              }
            }}
          >
            Add {selected.length || ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ChannelInfo({
  conversation,
  members,
  isWorkspaceManager,
  canAdd,
  onClose,
  onAddPeople,
}: {
  conversation: ConversationSummaryDTO;
  members: ShellMember[];
  isWorkspaceManager: boolean;
  canAdd: boolean;
  onClose: () => void;
  onAddPeople: () => void;
}) {
  const { slug, myId } = useChat();
  const router = useRouter();
  const { data: list = [] } = useMembers(conversation.id);
  const actions = useConversationActions(conversation.id);
  const isChannel = conversation.kind === "CHANNEL";
  const admin = isChannel && (conversation.myRole === "ADMIN" || isWorkspaceManager);
  // Channel admins style a channel; anyone in a group chat can style the group.
  const canStyle = !conversation.archived && (admin || conversation.kind === "GROUP");
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(conversation.name);
  const [purpose, setPurpose] = useState(conversation.purpose ?? "");
  const people = new Map(members.map((m) => [m.userId, m]));
  const color = conversationColor(conversation);
  const SelectedIcon = conversation.icon ? ICON_STYLE[conversation.icon]?.icon : undefined;

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong.");
    }
  };

  return (
    <aside aria-label="Conversation details" className="flex w-full flex-col border-s bg-background sm:w-80">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h2 className="text-sm font-semibold">Details</h2>
        <Button variant="ghost" size="icon-sm" aria-label="Close details" onClick={onClose}>
          <XIcon />
        </Button>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 overflow-y-auto p-4">
        {editing ? (
          <form
            className="grid gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              await run(() => actions.patch({ name, purpose }), "Channel updated");
              setEditing(false);
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="info-name">Name</Label>
              <Input id="info-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="info-purpose">Purpose</Label>
              <Input id="info-purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)} maxLength={250} />
            </div>
            <div className="flex gap-2">
              <Button size="sm" type="submit">
                Save
              </Button>
              <Button size="sm" variant="ghost" type="button" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="grid gap-1">
            <p className={cn("flex items-center gap-2 font-bold", color && COLOR_STYLE[color].text)}>
              {SelectedIcon ? <SelectedIcon className="size-4 shrink-0" strokeWidth={2.25} aria-hidden /> : null}
              {conversation.name}
            </p>
            {isChannel ? (
              <p className="text-sm text-muted-foreground">
                {conversation.visibility === "PRIVATE" ? "Private" : "Public"} channel
                {conversation.isAnnouncement ? " · announcements" : ""}
                {conversation.category ? ` · ${conversation.category.toLowerCase()}` : ""}
              </p>
            ) : null}
            {conversation.purpose ? <p className="text-sm">{conversation.purpose}</p> : null}
            {admin && !conversation.archived ? (
              <button
                type="button"
                className="justify-self-start text-sm text-primary hover:underline"
                onClick={() => setEditing(true)}
              >
                Edit name and purpose
              </button>
            ) : null}
          </div>
        )}

        {canStyle ? (
          <section className="grid gap-2" aria-label="Icon and colour">
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Icon and colour</h3>
            <div className="grid grid-cols-7 gap-1" role="radiogroup" aria-label="Channel icon">
              {ICONS.map((k) => {
                const { label, icon: Icon } = ICON_STYLE[k]!;
                const selected = conversation.icon === k;
                return (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={label}
                    title={label}
                    className={cn(
                      "grid aspect-square w-full place-items-center rounded-md border transition-colors",
                      selected
                        ? cn("border-transparent ring-2 ring-foreground/70", color ? COLOR_STYLE[color].tile : "bg-accent")
                        : "border-border text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                    onClick={() =>
                      void run(() => actions.patch({ icon: selected ? null : k }), selected ? "Icon removed" : "Icon updated")
                    }
                  >
                    <Icon className="size-4" strokeWidth={2.25} aria-hidden />
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">Click the selected icon again to go back to the default.</p>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Name colour">
              {COLORS.map((k) => {
                const selected = (conversation.color ?? null) === k;
                return (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={COLOR_STYLE[k].label}
                    title={COLOR_STYLE[k].label}
                    className={cn(
                      "grid size-7 place-items-center rounded-full ring-offset-2 ring-offset-background transition",
                      COLOR_STYLE[k].swatch,
                      selected ? "ring-2 ring-foreground" : "hover:scale-110",
                    )}
                    onClick={() => void run(() => actions.patch({ color: k }), "Colour updated")}
                  >
                    {selected ? <CheckIcon className="size-4 text-white" aria-hidden /> : null}
                  </button>
                );
              })}
              {conversation.color ? (
                <Button size="sm" variant="ghost" onClick={() => void run(() => actions.patch({ color: null }), "Colour reset")}>
                  Auto
                </Button>
              ) : null}
            </div>
          </section>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              run(() => actions.patch({ pinned: !conversation.pinned }), conversation.pinned ? "Unpinned" : "Pinned")
            }
          >
            {conversation.pinned ? <PinOffIcon /> : <PinIcon />} {conversation.pinned ? "Unpin" : "Pin"}
          </Button>
          {canAdd ? (
            <Button size="sm" variant="outline" onClick={onAddPeople}>
              <UserPlusIcon /> Add people
            </Button>
          ) : null}
        </div>

        <section className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label="Members">
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {list.length} {list.length === 1 ? "member" : "members"}
          </h3>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-1">
            {list.map((m) => (
              <li key={m.userId} className="flex items-center gap-2 rounded-md px-1 py-1 hover:bg-accent">
                <span className="relative">
                  <UserAvatar name={m.name} image={m.image} className="size-7" />
                  <PresenceDot userId={m.userId} overlay />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-1 text-sm">
                    <span className="min-w-0 truncate">
                      {m.name}
                      {m.userId === myId ? " (you)" : ""} <StatusBadge userId={m.userId} />
                    </span>
                    <MemberRole role={people.get(m.userId)?.role} />
                  </span>
                  {people.get(m.userId)?.jobTags[0] ? (
                    <span className="block truncate text-xs text-muted-foreground">
                      {people.get(m.userId)?.jobTags.join(", ")}
                    </span>
                  ) : null}
                </span>
                {isChannel && m.role === "ADMIN" ? <Badge variant="default">Admin</Badge> : null}
                {admin && m.userId !== myId ? (
                  <details className="relative">
                    <summary
                      className="cursor-pointer list-none rounded px-1 text-xs text-muted-foreground hover:bg-background"
                      aria-label={`Manage ${m.name}`}
                    >
                      •••
                    </summary>
                    <div className="absolute end-0 z-10 mt-1 grid w-44 gap-1 rounded-md border bg-popover p-1 text-sm shadow-md">
                      <button
                        type="button"
                        className="rounded px-2 py-1 text-start hover:bg-accent"
                        onClick={() => run(() => actions.setAdmin(m.userId, m.role !== "ADMIN"), "Updated")}
                      >
                        {m.role === "ADMIN" ? "Remove admin" : "Make admin"}
                      </button>
                      <button
                        type="button"
                        className="rounded px-2 py-1 text-start text-destructive hover:bg-accent"
                        onClick={() => run(() => actions.removeMember(m.userId), `${m.name} removed`)}
                      >
                        Remove from channel
                      </button>
                    </div>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        </section>

        {isChannel && (admin || conversation.restrictDownload || conversation.restrictForward || conversation.retentionDays) ? (
          <ChannelRestrictions conversation={conversation} editable={admin} canRetention={isWorkspaceManager} />
        ) : null}

        <div className="grid gap-2 border-t pt-4">
          {conversation.kind === "CHANNEL" || conversation.kind === "GROUP" ? (
            <ConfirmButton
              label={
                <>
                  <LogOutIcon /> Leave
                </>
              }
              title={`Leave ${conversation.name}?`}
              description={
                conversation.visibility === "PRIVATE"
                  ? "You will need to be added again to rejoin."
                  : "You can rejoin from Join public channels."
              }
              confirmLabel="Leave"
              destructive
              onConfirm={async () => {
                try {
                  await actions.leave();
                  router.push(`/w/${slug}`);
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : "Could not leave.");
                }
              }}
            />
          ) : null}
          {admin ? (
            <ConfirmButton
              label={
                conversation.archived ? (
                  <>
                    <ArchiveRestoreIcon /> Unarchive
                  </>
                ) : (
                  <>
                    <ArchiveIcon /> Archive channel
                  </>
                )
              }
              title={conversation.archived ? "Unarchive this channel?" : "Archive this channel?"}
              description={
                conversation.archived
                  ? "People can post again."
                  : "The channel becomes read-only for everyone. You can unarchive it later."
              }
              confirmLabel={conversation.archived ? "Unarchive" : "Archive"}
              destructive={!conversation.archived}
              onConfirm={() =>
                run(() => actions.patch({ archived: !conversation.archived }), conversation.archived ? "Unarchived" : "Archived")
              }
            />
          ) : null}
        </div>
      </div>
    </aside>
  );
}

/** Download and forwarding restrictions and the channel's own retention period. */
function ChannelRestrictions({
  conversation,
  editable,
  canRetention,
}: {
  conversation: ConversationSummaryDTO;
  editable: boolean;
  canRetention: boolean;
}) {
  const { slug } = useChat();
  const qc = useQueryClient();
  const [days, setDays] = useState(conversation.retentionDays ? String(conversation.retentionDays) : "");
  const save = async (body: Record<string, unknown>) => {
    try {
      await api(`/api/w/${slug}/conversations/${conversation.id}/restrictions`, { method: "PATCH", body });
      await qc.invalidateQueries({ queryKey: ["conversation", slug, conversation.id] });
      await qc.invalidateQueries({ queryKey: keys.conversations(slug) });
      toast.success("Saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save.");
    }
  };
  return (
    <section className="grid gap-2 border-t pt-4" aria-labelledby="restrictions-title">
      <h3 id="restrictions-title" className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Restrictions
      </h3>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4 accent-primary"
          checked={conversation.restrictDownload}
          disabled={!editable}
          onChange={(e) => void save({ restrictDownload: e.target.checked })}
        />
        <span>
          Turn off file downloads
          <span className="block text-xs text-muted-foreground">Images can still be viewed in the chat.</span>
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4 accent-primary"
          checked={conversation.restrictForward}
          disabled={!editable}
          onChange={(e) => void save({ restrictForward: e.target.checked })}
        />
        Turn off forwarding messages out of this channel
      </label>
      {canRetention ? (
        <form
          className="flex items-center gap-2 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ retentionDays: days.trim() ? Number(days) : null });
          }}
        >
          <Label htmlFor="channel-retention" className="font-normal">
            Keep messages for
          </Label>
          <Input
            id="channel-retention"
            type="number"
            min={7}
            placeholder="default"
            className="h-8 w-24"
            value={days}
            onChange={(e) => setDays(e.target.value)}
          />
          <span>days</span>
          <Button type="submit" size="sm" variant="outline">
            Save
          </Button>
        </form>
      ) : conversation.retentionDays ? (
        <p className="text-sm text-muted-foreground">Messages here are deleted after {conversation.retentionDays} days.</p>
      ) : null}
    </section>
  );
}
