"use client";

import type { ImportRow } from "@teamhub/core";
import { ROLE_LABEL } from "@teamhub/core/permissions";
import { UploadIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { importMembersAction } from "@/app/w/[slug]/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/chat/api-client";

const SAMPLE =
  "Email,Role,Location,Extension,Job titles,Department,Campaign,Site,Joined on\n" +
  "jane.doe@yourcompany.com,Agent,WFH,2041,Closer; Verifier,Sales,Solar US,Karachi,2025-01-31\n";

/** Invite many people at once from a spreadsheet saved as CSV: check first, then invite the valid rows. */
export function ImportMembers({ slug }: { slug: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ email: string; link: string; emailed: boolean }[] | null>(null);

  async function choose(file: File) {
    setDone(null);
    setRows(null);
    if (file.size > 1_000_000) return toast.error("The file is too large (1 MB at most).");
    const text = await file.text();
    setCsv(text);
    setFileName(file.name);
    setBusy(true);
    try {
      setRows(
        (await api<{ rows: ImportRow[] }>(`/api/w/${slug}/admin/import/preview`, { method: "POST", body: { csv: text } })).rows,
      );
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function run() {
    if (!csv) return;
    setBusy(true);
    const r = await importMembersAction(slug, csv);
    setBusy(false);
    if (!r.ok) return toast.error(r.error);
    setDone(r.data.invited);
    setRows(null);
    setCsv(null);
    toast.success(`Invited ${r.data.invited.length} ${r.data.invited.length === 1 ? "person" : "people"}.`);
    router.refresh();
  }

  const valid = rows?.filter((r) => !r.error).length ?? 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Import people from a CSV file</CardTitle>
        <CardDescription>
          One person per row. Columns: Email (required), Role, Location (Office or WFH), Extension, Job titles, Department,
          Campaign, Site, Joined on (YYYY-MM-DD). Separate several job titles or teams with semicolons. Missing teams are created.{" "}
          <a
            className="underline"
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE)}`}
            download="teamhub-import-template.csv"
          >
            Download a template
          </a>
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            aria-label="CSV file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void choose(f);
              e.target.value = "";
            }}
          />
          <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
            <UploadIcon /> Choose CSV file
          </Button>
          {fileName ? <span className="text-sm text-muted-foreground">{fileName}</span> : null}
        </div>
        {rows ? (
          <div className="grid gap-3" data-testid="import-preview">
            <p className="text-sm">
              {valid} of {rows.length} rows ready to invite
              {rows.length - valid ? `; ${rows.length - valid} will be skipped` : ""}.
            </p>
            <div className="max-h-80 overflow-auto rounded-md border">
              <table className="data-table w-full text-sm">
                <thead className="sticky top-0 bg-muted text-start text-xs text-muted-foreground">
                  <tr>
                    <th className="px-2 py-1.5 text-start">Row</th>
                    <th className="px-2 py-1.5 text-start">Email</th>
                    <th className="px-2 py-1.5 text-start">Role</th>
                    <th className="px-2 py-1.5 text-start">Teams</th>
                    <th className="px-2 py-1.5 text-start">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.line} className="border-t">
                      <td className="px-2 py-1.5 text-muted-foreground">{r.line}</td>
                      <td className="px-2 py-1.5">{r.email || "—"}</td>
                      <td className="px-2 py-1.5">{ROLE_LABEL[r.role]}</td>
                      <td className="px-2 py-1.5">{r.teams.map((t) => t.name).join(", ")}</td>
                      <td className={r.error ? "px-2 py-1.5 text-destructive" : "px-2 py-1.5 text-success"}>
                        {r.error ?? "Will be invited"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <Button disabled={busy || valid === 0} onClick={() => void run()}>
                Invite {valid} {valid === 1 ? "person" : "people"}
              </Button>
            </div>
          </div>
        ) : null}
        {done?.length ? (
          <div className="grid gap-2" data-testid="import-result">
            <p className="text-sm">
              {done.every((d) => d.emailed)
                ? "Invites were emailed."
                : "Send these links to the people below (email is not set up, or some emails failed):"}
            </p>
            <ul className="max-h-60 overflow-auto rounded-md border text-sm">
              {done.map((d) => (
                <li key={d.email} className="flex items-center gap-2 border-t px-2 py-1.5 first:border-t-0">
                  <span className="min-w-0 flex-1 truncate">{d.email}</span>
                  {d.emailed ? (
                    <span className="text-xs text-muted-foreground">Emailed</span>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void navigator.clipboard.writeText(d.link).then(() => toast.success("Link copied"))}
                    >
                      Copy link
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
