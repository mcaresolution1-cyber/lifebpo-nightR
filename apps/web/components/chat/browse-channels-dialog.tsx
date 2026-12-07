"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { HashIcon, MegaphoneIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/realtime-provider";

interface Joinable {
  id: string;
  name: string | null;
  purpose: string | null;
  isAnnouncement: boolean;
  memberCount: number;
}

export function BrowseChannelsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { slug } = useChat();
  const router = useRouter();
  const qc = useQueryClient();
  const [query, setQuery] = useState("");
  const [joining, setJoining] = useState<string | null>(null);
  const { data = [], isLoading } = useQuery({
    queryKey: keys.joinable(slug),
    queryFn: () => api<Joinable[]>(`/api/w/${slug}/channels`),
    enabled: open,
  });
  const list = data.filter((c) => !query || (c.name ?? "").toLowerCase().includes(query.toLowerCase()));

  async function join(id: string) {
    setJoining(id);
    try {
      await api(`/api/w/${slug}/conversations/${id}/actions`, { method: "POST", body: { action: "join" } });
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.conversations(slug) }),
        qc.invalidateQueries({ queryKey: keys.joinable(slug) }),
      ]);
      onOpenChange(false);
      router.push(`/w/${slug}/c/${id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not join.");
    } finally {
      setJoining(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Join public channels</DialogTitle>
          <DialogDescription>Public channels you are not in yet.</DialogDescription>
        </DialogHeader>
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search channels"
          aria-label="Search channels"
          autoFocus
        />
        <ul className="max-h-80 divide-y overflow-y-auto rounded-md border">
          {isLoading ? <li className="p-4 text-sm text-muted-foreground">Loading…</li> : null}
          {!isLoading && list.length === 0 ? (
            <li className="p-4 text-center text-sm text-muted-foreground">No public channels to join.</li>
          ) : null}
          {list.map((c) => (
            <li key={c.id} className="flex items-center gap-3 p-3">
              {c.isAnnouncement ? (
                <MegaphoneIcon className="size-4 text-muted-foreground" aria-hidden />
              ) : (
                <HashIcon className="size-4 text-muted-foreground" aria-hidden />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{c.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {c.memberCount} {c.memberCount === 1 ? "member" : "members"}
                  {c.purpose ? ` · ${c.purpose}` : ""}
                </p>
              </div>
              <Button size="sm" onClick={() => join(c.id)} disabled={joining === c.id}>
                Join
              </Button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
