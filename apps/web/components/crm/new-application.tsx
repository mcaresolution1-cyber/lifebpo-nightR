"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { crmApi } from "./crm-api";

/** Opens a new application: the server creates the Lead ID, then the form opens. */
export function NewApplication({ slug }: { slug: string }) {
  const router = useRouter();
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    crmApi<{ id: string }>(`/api/w/${slug}/crm/leads`, { method: "POST" })
      .then(({ id }) => router.replace(`/w/${slug}/crm/apply/${encodeURIComponent(id)}`))
      .catch((e: Error) => setError(e.message));
  }, [slug, router]);
  return (
    <p className={error ? "p-6 text-sm text-destructive" : "p-6 text-sm text-muted-foreground"}>
      {error ?? "Opening a new application…"}
    </p>
  );
}
