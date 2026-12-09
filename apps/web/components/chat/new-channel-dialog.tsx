"use client";

import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ShellMember } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormMessage } from "@/components/ui/form-message";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/realtime-provider";
import { PeoplePicker } from "./people-picker";

export interface ChannelPermissions {
  createPublic: boolean;
  createPrivate: boolean;
  announcement: boolean;
}

const CATEGORIES = [
  { value: "PROJECT", label: "Project" },
  { value: "DEPARTMENT", label: "Department" },
  { value: "INTEREST", label: "Interest" },
  { value: "OTHER", label: "Other" },
];

export function NewChannelDialog({
  members,
  permissions,
  open,
  onOpenChange,
}: {
  members: ShellMember[];
  permissions: ChannelPermissions;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { slug, myId } = useChat();
  const router = useRouter();
  const qc = useQueryClient();
  const [step, setStep] = useState<1 | 2>(1);
  const [form, setForm] = useState({
    category: "OTHER",
    name: "",
    purpose: "",
    visibility: permissions.createPublic ? "PUBLIC" : "PRIVATE",
    isAnnouncement: false,
  });
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  function reset() {
    setStep(1);
    setForm({
      category: "OTHER",
      name: "",
      purpose: "",
      visibility: permissions.createPublic ? "PUBLIC" : "PRIVATE",
      isAnnouncement: false,
    });
    setMemberIds([]);
    setError(undefined);
  }

  async function create() {
    setPending(true);
    setError(undefined);
    try {
      const conv = await api<ConversationSummaryDTO>(`/api/w/${slug}/conversations`, {
        method: "POST",
        body: { type: "channel", ...form, memberIds },
      });
      await qc.invalidateQueries({ queryKey: keys.conversations(slug) });
      onOpenChange(false);
      reset();
      router.push(`/w/${slug}/c/${conv.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the channel.");
      setStep(1);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{step === 1 ? "Create a channel" : `Add people to ${form.name}`}</DialogTitle>
          <DialogDescription>
            {step === 1 ? "Channels are where a team, campaign or topic talks." : "You can also add people later."}
          </DialogDescription>
        </DialogHeader>
        {step === 1 ? (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (form.name.trim().length < 2) return setError("Channel name is too short.");
              setError(undefined);
              setStep(2);
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="ch-type">Type</Label>
              <NativeSelect id="ch-type" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="ch-name">Name</Label>
              <Input
                id="ch-name"
                value={form.name}
                maxLength={80}
                required
                autoFocus
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. medicare-night-shift"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="ch-purpose">Purpose (optional)</Label>
              <Input
                id="ch-purpose"
                value={form.purpose}
                maxLength={250}
                onChange={(e) => setForm({ ...form, purpose: e.target.value })}
              />
            </div>
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-medium">Privacy</legend>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="visibility"
                  className="mt-1"
                  checked={form.visibility === "PUBLIC"}
                  disabled={!permissions.createPublic}
                  onChange={() => setForm({ ...form, visibility: "PUBLIC" })}
                />
                <span>
                  <span className="font-medium">Public</span>
                  <span className="block text-muted-foreground">
                    Anyone in the workspace can find and join it.
                    {permissions.createPublic ? "" : " (Your role cannot create public channels.)"}
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="visibility"
                  className="mt-1"
                  checked={form.visibility === "PRIVATE"}
                  disabled={!permissions.createPrivate}
                  onChange={() => setForm({ ...form, visibility: "PRIVATE" })}
                />
                <span>
                  <span className="font-medium">Private</span>
                  <span className="block text-muted-foreground">Only people who are added can see it.</span>
                </span>
              </label>
            </fieldset>
            {permissions.announcement ? (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={form.isAnnouncement}
                  onChange={(e) => setForm({ ...form, isAnnouncement: e.target.checked })}
                />
                <span>
                  <span className="font-medium">Announcement channel</span>
                  <span className="block text-muted-foreground">Only channel admins and workspace leaders can post.</span>
                </span>
              </label>
            ) : null}
            <FormMessage message={error} />
            <DialogFooter>
              <Button type="submit">Next</Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="grid gap-4">
            <PeoplePicker members={members} selected={memberIds} onChange={setMemberIds} exclude={[myId]} autoFocus />
            <FormMessage message={error} />
            <DialogFooter>
              <Button variant="outline" onClick={() => setStep(1)}>
                Back
              </Button>
              <Button onClick={create} disabled={pending}>
                {pending
                  ? "Creating…"
                  : memberIds.length
                    ? `Create with ${memberIds.length} ${memberIds.length === 1 ? "person" : "people"}`
                    : "Create channel"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
