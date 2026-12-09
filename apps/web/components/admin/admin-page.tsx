import type { ReactNode } from "react";
import { Page, PageHeader } from "@/components/ui/page";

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
    <Page size={wide ? "wide" : "default"}>
      <PageHeader title={title} description={description}>
        {actions}
      </PageHeader>
      {children}
    </Page>
  );
}
