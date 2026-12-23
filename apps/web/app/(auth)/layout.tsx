import { agencyBySlug } from "@teamhub/core";
import { cookies, headers } from "next/headers";
import type { CSSProperties, ReactNode } from "react";
import { APP_NAME, BrandMark } from "@/components/brand";
import { initials } from "@/lib/utils";

/**
 * Sign-in, invite and password pages. On a partner agency's sign-in page (/a/{agency}), and in a browser that last
 * used one, they carry the agency's name and colour instead of the company's.
 */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const [h, c] = await Promise.all([headers(), cookies()]);
  const asked = h.get("x-portal");
  const slug = asked ?? c.get("th_portal")?.value;
  const brand = slug && slug !== "none" ? await agencyBySlug(slug) : null;
  return (
    <main
      className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-muted/40 px-4 py-10"
      style={
        brand
          ? ({ "--primary": brand.color, "--ring": brand.color, "--primary-foreground": "#ffffff" } as CSSProperties)
          : undefined
      }
    >
      {brand ? (
        <div className="grid justify-items-center gap-2 text-center" data-testid="portal-brand">
          <div className="flex items-center gap-2 text-xl font-semibold">
            <span
              aria-hidden
              className="flex size-9 items-center justify-center rounded-lg text-sm font-bold text-white"
              style={{ backgroundColor: brand.color }}
            >
              {initials(brand.name)}
            </span>
            <span>{brand.name}</span>
          </div>
          {brand.tagline ? <p className="text-sm text-muted-foreground">{brand.tagline}</p> : null}
        </div>
      ) : (
        <div className="flex items-center gap-2 text-xl font-semibold">
          <BrandMark />
          <span>{APP_NAME}</span>
        </div>
      )}
      <div className="w-full max-w-sm">{children}</div>
      {brand && asked ? (
        <a href="/login?company=1" className="text-xs text-muted-foreground hover:underline">
          Not with {brand.name}? Company sign-in
        </a>
      ) : null}
    </main>
  );
}
