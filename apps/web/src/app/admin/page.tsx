import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";
import { notFound } from "next/navigation";
import { PageHeading } from "../../components/ui";
import { requireProfile, verifyAdminAccess } from "../../lib/auth/server";

export const metadata: Metadata = { title: "Administrator" };

export default async function AdminPage() {
  const { profile } = await requireProfile("/admin");
  if (!profile.roles.includes("admin") || !(await verifyAdminAccess())) notFound();

  return (
    <div className="page-content">
      <PageHeading title="Administrator" description="Verify your authorized administration access." />
      <section className="panel info-panel">
        <span className="icon-tile"><ShieldCheck aria-hidden="true" size={22} /></span>
        <h2>Administrator access verified</h2>
        <p className="muted">Your current role has been checked by the Fixora backend.</p>
      </section>
    </div>
  );
}
