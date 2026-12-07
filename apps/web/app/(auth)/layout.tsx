import type { ReactNode } from "react";
import { APP_NAME, BrandMark } from "@/components/brand";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-muted/40 px-4 py-10">
      <div className="flex items-center gap-2 text-xl font-semibold">
        <BrandMark />
        <span>{APP_NAME}</span>
      </div>
      <div className="w-full max-w-sm">{children}</div>
    </main>
  );
}
