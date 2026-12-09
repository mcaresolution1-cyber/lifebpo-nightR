import type * as React from "react";
import { cn } from "@/lib/utils";

const WIDTH = { narrow: "max-w-2xl", default: "max-w-5xl", wide: "max-w-6xl" } as const;

/** Every page's frame: one width scale and the same padding and rhythm everywhere. */
export function Page({ size = "default", className, ...props }: React.ComponentProps<"div"> & { size?: keyof typeof WIDTH }) {
  return (
    <div
      className={cn("enter mx-auto flex w-full flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8 lg:px-8", WIDTH[size], className)}
      {...props}
    />
  );
}

/** Page title with an optional one-line description and actions that wrap below on small screens. */
export function PageHeader({
  title,
  description,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="grid min-w-0 gap-1">
        <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </header>
  );
}
