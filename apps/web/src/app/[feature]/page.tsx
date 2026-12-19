import { features, type Feature } from "@fixora/shared/features";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EmptyState, PageHeading } from "../../components/ui";
import { featureIcons } from "../../lib/navigation";
import { requireProfile } from "../../lib/auth/server";

type PageProps = { params: Promise<{ feature: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return Object.keys(features).filter(feature => !["my-devices", "live-repair", "repair-history"].includes(feature)).map((feature) => ({ feature }));
}

function isFeature(value: string): value is Feature {
  return Object.hasOwn(features, value);
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { feature } = await params;
  return isFeature(feature) ? { title: features[feature].title } : {};
}

export default async function FeaturePage({ params }: PageProps) {
  const { feature } = await params;
  if (!isFeature(feature)) notFound();

  await requireProfile(`/${feature}`);
  const details = features[feature];
  return (
    <div className="page-content">
      <PageHeading title={details.title} description={details.summary} />
      <EmptyState icon={featureIcons[feature]} title={details.emptyTitle} description={details.emptyText} />
    </div>
  );
}
