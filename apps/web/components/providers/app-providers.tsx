"use client";

import { ThemeProvider } from "next-themes";
import { Direction } from "radix-ui";
import type { ReactNode } from "react";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useCalls } from "@/lib/chat/calls";
import { I18nProvider } from "@/lib/i18n/client";
import { dirOf, type Locale } from "@/lib/i18n/core";

export function AppProviders({ locale, children }: { locale: Locale; children: ReactNode }) {
  const dir = dirOf(locale);
  // While a call fills the screen, notices go to the top so they never cover the call's controls.
  const callOpen = useCalls((s) => !!s.joined && !s.minimized);
  const corner = dir === "rtl" ? "bottom-left" : "bottom-right";
  return (
    <I18nProvider locale={locale}>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
        <Direction.Provider dir={dir}>
          <TooltipProvider delayDuration={300}>
            {children}
            <Toaster richColors closeButton dir={dir} position={callOpen ? "top-center" : corner} />
          </TooltipProvider>
        </Direction.Provider>
      </ThemeProvider>
    </I18nProvider>
  );
}
