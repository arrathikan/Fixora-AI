import type { Metadata } from "next";
import { KnowledgeAdmin } from "../../components/knowledge-admin";
import { notFound } from "next/navigation";
import { PageHeading } from "../../components/ui";
import { requireProfile, verifyAdminAccess } from "../../lib/auth/server";

export const metadata: Metadata = { title: "Administrator" };

export default async function AdminPage() {
  const { profile, csrf } = await requireProfile("/admin");
  if (!profile.roles.includes("admin") || !(await verifyAdminAccess())) notFound();

  return (
    <div className="page-content">
      <PageHeading title="Repair knowledge" description="Manage authorized sources and review each excerpt before publication." />
      <KnowledgeAdmin csrf={csrf} />
    </div>
  );
}
