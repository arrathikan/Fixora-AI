import { features, type Feature } from "@fixora/shared/features";
import type { Metadata } from "next";
import { FeatureCard, PageHeading } from "../../components/ui";
import { featureIcons } from "../../lib/navigation";

import { requireProfile } from "../../lib/auth/server";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  await requireProfile("/dashboard");
  return (
    <div className="page-content">
      <PageHeading title="Dashboard" description="Open a repair workspace, look up a planned guide, or check your device records." />
      <section className="feature-section" aria-labelledby="workspace-tools">
        <header className="section-heading">
          <h2 id="workspace-tools">Workspace tools</h2>
          <p>Manage your registered devices, and explore repair tools planned for later stages.</p>
        </header>
        <div className="feature-grid">
          {(Object.keys(features) as Feature[]).map((key) => (
            <FeatureCard key={key} href={`/${key}`} title={features[key].action} description={features[key].summary} icon={featureIcons[key]} />
          ))}
        </div>
      </section>
    </div>
  );
}
