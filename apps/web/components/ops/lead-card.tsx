"use client";

import type { LeadCardMeta } from "@teamhub/core";
import type { MessageDTO } from "@teamhub/core/realtime-types";
import { ArrowRightIcon, KanbanSquareIcon } from "lucide-react";
import Link from "next/link";
import { clockTime } from "@/components/chat/format";
import { Badge } from "@/components/ui/badge";
import { useChat } from "@/lib/chat/realtime-provider";
import { useT } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { STAGE_LABEL, STAGE_TONE } from "./stages";

/** A lead's stage change, posted in its channel. Holds no personal data; the link opens the lead if you may see it. */
export function LeadCard({ m }: { m: MessageDTO }) {
  const t = useT();
  const { slug, names } = useChat();
  const meta = m.meta as unknown as LeadCardMeta | null;
  if (!meta) return null;
  const by = (m.senderId ? names[m.senderId] : undefined) ?? t("Someone");
  return (
    <div className="px-4 py-1" data-seq={m.seq} data-message-id={m.id} data-testid="lead-message">
      <div
        className={cn(
          "mx-auto flex max-w-xl items-center gap-3 rounded-md border border-s-4 px-3 py-2 text-sm",
          STAGE_TONE[meta.stage],
        )}
      >
        <KanbanSquareIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {t("Lead {ref}", { ref: meta.ref })} · {meta.customerName}
          </p>
          <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            {meta.fromStage ? (
              <>
                <Badge variant="outline">{t(STAGE_LABEL[meta.fromStage])}</Badge>
                <ArrowRightIcon className="size-3 rtl:rotate-180" aria-label={t("to")} />
              </>
            ) : null}
            <Badge>{t(STAGE_LABEL[meta.stage])}</Badge>
            <span>
              {meta.fromStage ? t("Moved by {name}", { name: by }) : t("Created by {name}", { name: by })} ·{" "}
              {clockTime(m.createdAt)}
              {meta.assigneeName ? ` · ${t("Assigned to {name}", { name: meta.assigneeName })}` : ""}
              {meta.campaignName ? ` · ${meta.campaignName}` : ""}
            </span>
          </p>
        </div>
        <Link href={`/w/${slug}/leads?lead=${meta.leadId}`} className="shrink-0 text-xs font-medium underline">
          {t("Open lead")}
        </Link>
      </div>
    </div>
  );
}
