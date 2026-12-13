import { Body, Panel, Screen, ScreenHeading, SectionTitle } from "../components/ui";

export default function AboutScreen() {
  return (
    <Screen>
      <ScreenHeading title="About Fixora AI" description="A repair copilot in development for supported consumer devices." />
      <Panel>
        <SectionTitle>Application preview</SectionTitle>
        <Body>This release includes navigation, appearance settings, and a live API health check. Camera and voice guidance, diagnostics, and saved records are planned.</Body>
      </Panel>
      <Panel>
        <SectionTitle>Repair scope</SectionTitle>
        <Body>The first guided workflows will focus on reviewed, externally accessible tasks. Hazardous work needs a qualified professional.</Body>
      </Panel>
    </Screen>
  );
}
