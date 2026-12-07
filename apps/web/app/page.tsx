import { listMyWorkspaces } from "@teamhub/core";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";

export default async function Home() {
  const session = await getSession();
  if (!session) redirect("/login");
  const workspaces = await listMyWorkspaces(session.user.id);
  redirect(workspaces[0] ? `/w/${workspaces[0].slug}` : "/no-workspace");
}
