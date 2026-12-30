import { isTechAdmin, listMyWorkspaces } from "@teamhub/core";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";

export default async function Home() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (await isTechAdmin(session.user.id)) redirect("/tech");
  const workspaces = await listMyWorkspaces(session.user.id);
  redirect(workspaces[0] ? `/w/${workspaces[0].slug}` : "/no-workspace");
}
