import { features, type Feature } from "@fixora/shared/features";
import { Body, Panel, Screen, ScreenHeading, SectionTitle, StatusBadge } from "./ui";

export function FeatureScreen({ feature }: { feature: Feature }) {
  const item = features[feature];
  return (
    <Screen>
      <ScreenHeading title={item.title} description={item.summary} />
      <Panel>
        <StatusBadge label="Planned" />
        <SectionTitle>{item.emptyTitle}</SectionTitle>
        <Body>{item.emptyText}</Body>
      </Panel>
    </Screen>
  );
}
