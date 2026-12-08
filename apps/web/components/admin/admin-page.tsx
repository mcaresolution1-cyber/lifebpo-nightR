import type { ReactNode } from "react";

/** Heading and description shared by the admin console pages. */
export function AdminPage({
  title,
  description,
  actions,
  wide,
  children,
}: {
  title: string;
  description: string;
  actions?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`mx-auto grid gap-6 p-6 ${wide ? "max-w-6xl" : "max-w-4xl"}`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}
