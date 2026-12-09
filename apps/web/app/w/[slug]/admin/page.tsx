import { notFound, redirect } from "next/navigation";
import { adminSections } from "@/lib/admin-sections";
import { requireActor } from "@/lib/session";

/** /admin opens the first section I may use. */
export default async function AdminHome({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const first = adminSections(await requireActor(slug))[0];
  if (!first) notFound();
  redirect(`/w/${slug}/admin/${first.slug}`);
}
