"use client";

import { useState, useTransition } from "react";
import { deleteWorkspaceAction } from "@/app/w/[slug]/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { FormMessage } from "@/components/ui/form-message";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** The owner's "Delete workspace" danger zone: confirmed by typing the workspace URL. */
export function DeleteWorkspace({ slug, name, members }: { slug: string; name: string; members: number }) {
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const matches = typed.trim().toLowerCase() === slug;

  const remove = () =>
    start(async () => {
      setError(null);
      const res = await deleteWorkspaceAction(slug, typed);
      if (!res.ok) return setError(res.error);
      // A full load, so nothing from the deleted workspace stays on screen; "/" opens another workspace or the
      // "no workspace" page.
      window.location.replace("/");
    });

  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle>Delete workspace</CardTitle>
        <CardDescription>
          Deletes {name} and everything in it for all {members} {members === 1 ? "member" : "members"}: channels, messages, files,
          CRM applications, attendance, reports and the audit log. People keep their accounts and any other workspace they belong
          to. This cannot be undone.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Dialog onOpenChange={(open) => (open ? null : (setTyped(""), setError(null)))}>
          <DialogTrigger asChild>
            <Button variant="destructive">Delete workspace…</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>Delete {name}?</DialogTitle>
            <DialogDescription>
              Everything in this workspace is removed for everyone, permanently. Type <strong>{slug}</strong> to confirm.
            </DialogDescription>
            <div className="grid gap-2">
              <Label htmlFor="confirm-workspace">Workspace URL</Label>
              <Input
                id="confirm-workspace"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                placeholder={slug}
              />
              <FormMessage message={error} />
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
              <Button variant="destructive" disabled={!matches || pending} onClick={remove}>
                {pending ? "Deleting…" : "Delete forever"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
