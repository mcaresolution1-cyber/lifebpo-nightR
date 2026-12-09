"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { updateProfileAction } from "@/app/w/[slug]/actions";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/lib/i18n/client";

export function ProfileForm({ slug, name, email }: { slug: string; name: string; email: string }) {
  const t = useT();
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const value = String(new FormData(e.currentTarget).get("name") ?? "");
        setError(undefined);
        start(async () => {
          const res = await updateProfileAction(slug, { name: value });
          if (res.ok) toast.success(t("Profile saved"));
          else setError(res.error);
        });
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor="profile-email">{t("Email")}</Label>
        <Input id="profile-email" value={email} disabled readOnly />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="profile-name">{t("Full name")}</Label>
        <Input id="profile-name" name="name" defaultValue={name} required minLength={2} maxLength={80} />
      </div>
      <FormMessage message={error} />
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? t("Saving…") : t("Save profile")}
        </Button>
      </div>
    </form>
  );
}
