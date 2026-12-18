import { useAuth } from "../../components/auth-provider";
import { ActionButton, Body, Panel, Screen, ScreenHeading, SectionTitle, StatusBadge } from "../../components/ui";

export default function LoginScreen() {
  const auth = useAuth();
  const disabled = !auth.configured || auth.state.phase === "loading" || auth.state.busy !== null;

  return (
    <Screen>
      <ScreenHeading title="Welcome to Fixora AI" description="Sign in to access your device workspace and keep your profile up to date." />
      <Panel>
        {auth.state.phase === "loading" && <StatusBadge label="Restoring session…" tone="neutral" />}
        {auth.state.busy === "login" && <StatusBadge label="Waiting for secure sign-in…" tone="neutral" />}
        {auth.state.busy === "logout" && <StatusBadge label="Finishing sign-out…" tone="neutral" />}
        {auth.state.message && <StatusBadge label={auth.state.message} tone="danger" />}
        <SectionTitle>Fixora account</SectionTitle>
        <Body>Continue in your device's browser to sign in or manage your account. New accounts require email verification.</Body>
        <ActionButton title="Sign in" primary disabled={disabled} onPress={() => { void auth.signIn("login"); }} />
        <ActionButton title="Create an account" disabled={disabled} onPress={() => { void auth.signIn("register"); }} />
        <ActionButton title="Forgot password" disabled={disabled} onPress={() => { void auth.signIn("forgot"); }} />
      </Panel>
    </Screen>
  );
}
