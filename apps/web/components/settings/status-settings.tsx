"use client";

import { useState } from "react";
import { SetStatusDialog, StatusBadge } from "@/components/chat/custom-status";
import { Button } from "@/components/ui/button";
import { useChat } from "@/lib/chat/realtime-provider";
import { useT } from "@/lib/i18n/client";
import { useStatusOf } from "@/lib/notify/status";

export function StatusSettings() {
  const { myId } = useChat();
  const t = useT();
  const status = useStatusOf(myId);
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="min-w-0 flex-1 text-sm">
        {status ? (
          <StatusBadge userId={myId} withText className="text-base" />
        ) : (
          <span className="text-muted-foreground">{t("No status set")}</span>
        )}
      </p>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        {status ? t("Change status") : t("Set a status")}
      </Button>
      {open ? <SetStatusDialog open onOpenChange={setOpen} /> : null}
    </div>
  );
}
