import { Body, NavCard, Panel, Screen, ScreenHeading, SectionTitle } from "../../components/ui";

export default function ProfileScreen() {
  return (
    <Screen>
      <ScreenHeading title="Profile" description="Find local app preferences and information about Fixora AI." />
      <Panel>
        <SectionTitle>Accounts are planned</SectionTitle>
        <Body>This preview works without an account and stores no profile records.</Body>
      </Panel>
      <NavCard href="/settings" title="Settings" summary="Appearance and backend connection" icon="settings" />
      <NavCard href="/about" title="About" summary="Development status and repair scope" icon="about" />
    </Screen>
  );
}
