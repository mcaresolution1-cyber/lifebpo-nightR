"use client";

import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";
import { useLocale, useT } from "@/lib/i18n/client";
import { LOCALE_NAME, LOCALES } from "@/lib/i18n/core";

function timeZones(current: string): string[] {
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return all.includes(current) ? all : [current, ...all];
}

export function RegionSettings({ slug, timezone }: { slug: string; timezone: string }) {
  const t = useT();
  const locale = useLocale();
  const [tz, setTz] = useState(timezone);
  const [busy, setBusy] = useState(false);
  const browserTz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : null;

  async function save(body: { locale?: string; timezone?: string }) {
    setBusy(true);
    try {
      await api(`/api/w/${slug}/me/settings`, { method: "PATCH", body });
      if (body.locale) {
        // Direction and every server-rendered string change, so reload the whole page.
        window.location.reload();
        return;
      }
      if (body.timezone) setTz(body.timezone);
      toast.success(t("Saved"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Could not save."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <Label htmlFor="pref-locale">{t("Display language")}</Label>
        <NativeSelect
          id="pref-locale"
          className="max-w-xs"
          value={locale}
          disabled={busy}
          onChange={(e) => void save({ locale: e.target.value })}
        >
          {LOCALES.map((l) => (
            <option key={l} value={l} lang={l}>
              {LOCALE_NAME[l]}
            </option>
          ))}
        </NativeSelect>
        <p className="text-xs text-muted-foreground">{t("Urdu shows the app right to left.")}</p>
      </div>
      <div className="grid gap-1">
        <Label htmlFor="pref-tz">{t("Time zone")}</Label>
        <div className="flex flex-wrap gap-2">
          <NativeSelect
            id="pref-tz"
            className="max-w-xs"
            value={tz}
            disabled={busy}
            onChange={(e) => void save({ timezone: e.target.value })}
          >
            {timeZones(tz).map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, " ")}
              </option>
            ))}
          </NativeSelect>
          {browserTz && browserTz !== tz ? (
            <Button type="button" variant="outline" disabled={busy} onClick={() => void save({ timezone: browserTz })}>
              {t("Use this device's time zone ({tz})", { tz: browserTz })}
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">{t("Used for your Do Not Disturb schedule and email digests.")}</p>
      </div>
    </div>
  );
}

export function ThemeSettings() {
  const t = useT();
  const { theme, setTheme } = useTheme();
  // The chosen theme is only known in the browser.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const options = [
    { value: "light", label: t("Light"), icon: SunIcon },
    { value: "dark", label: t("Dark"), icon: MoonIcon },
    { value: "system", label: t("System"), icon: MonitorIcon },
  ];
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("Theme")}>
      {options.map((o) => {
        const on = mounted && (theme ?? "system") === o.value;
        return (
          <Button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            variant={on ? "default" : "outline"}
            onClick={() => setTheme(o.value)}
          >
            <o.icon /> {o.label}
          </Button>
        );
      })}
    </div>
  );
}
