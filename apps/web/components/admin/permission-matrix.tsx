"use client";

import type { MatrixRow } from "@teamhub/core";
import { ROLE_LABEL, ROLES, type Scope } from "@teamhub/core/permissions";
import { RotateCcwIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/chat/api-client";
import { cn } from "@/lib/utils";

const SCOPE_NOTE: Record<Scope, string> = {
  all: "",
  dept: "own departments",
  teams: "own teams",
  team: "own team",
  assigned: "assigned to them",
  self: "only themselves",
  none: "",
};

export function PermissionMatrix({ slug, initial }: { slug: string; initial: MatrixRow[] }) {
  const [matrix, setMatrix] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const editable = matrix.some((r) => ROLES.some((role) => r.cells[role].editable));

  async function set(permission: string, role: string, allowed: boolean | null) {
    const key = `${permission}:${role}`;
    setBusy(key);
    try {
      setMatrix(
        (
          await api<{ matrix: MatrixRow[] }>(`/api/w/${slug}/admin/permissions`, {
            method: "PUT",
            body: { permission, role, allowed },
          })
        ).matrix,
      );
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="max-h-[75vh] overflow-auto rounded-xl border bg-card shadow-card">
      <table className="data-table w-full text-sm" data-testid="permission-matrix">
        <thead className="bg-muted text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-start font-medium">Permission</th>
            {ROLES.map((r) => (
              <th key={r} className="px-2 py-2 text-center font-medium">
                {ROLE_LABEL[r]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.map((row) => (
            <tr key={row.permission} className="border-t">
              <th scope="row" className="px-3 py-2 text-start font-normal">
                {row.label}
              </th>
              {ROLES.map((role) => {
                const cell = row.cells[role];
                const on = cell.scope !== "none";
                const id = `${row.permission}:${role}`;
                return (
                  <td
                    key={role}
                    className={cn("px-2 py-2 text-center align-top", cell.overridden && "bg-amber-50 dark:bg-amber-400/10")}
                  >
                    <div className="flex flex-col items-center gap-0.5">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        checked={on}
                        disabled={!cell.editable || busy === id}
                        aria-label={`${ROLE_LABEL[role]}: ${row.label}`}
                        onChange={(e) => void set(row.permission, role, e.target.checked)}
                      />
                      {on && SCOPE_NOTE[cell.scope] ? (
                        <span className="text-[11px] leading-tight text-muted-foreground">{SCOPE_NOTE[cell.scope]}</span>
                      ) : null}
                      {cell.overridden && cell.editable ? (
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          className="size-5"
                          aria-label={`Reset ${ROLE_LABEL[role]}: ${row.label} to the default`}
                          title="Back to the default"
                          onClick={() => void set(row.permission, role, null)}
                        >
                          <RotateCcwIcon className="size-3" />
                        </Button>
                      ) : null}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {!editable ? (
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">You can view these permissions but not change them.</p>
      ) : (
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">Highlighted cells differ from the default.</p>
      )}
    </div>
  );
}
