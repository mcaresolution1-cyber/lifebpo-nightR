import type * as React from "react";
import { cn } from "@/lib/utils";

/** Native select styled to match inputs: accessible and keyboard-friendly by default. */
export function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm transition-[border-color,box-shadow] outline-hidden focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
