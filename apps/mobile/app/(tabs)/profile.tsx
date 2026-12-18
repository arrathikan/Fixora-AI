import { minimumTouchTarget, radius, space, type } from "@fixora/shared/tokens";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useAuth } from "../../components/auth-provider";
import { useTheme } from "../../components/providers";
import { ActionButton, Body, NavCard, Panel, Screen, ScreenHeading, SectionTitle, StatusBadge } from "../../components/ui";
import { AuthError, languages, type Language, type UserProfile } from "../../lib/auth-contracts";

const languageLabels: Record<Language, string> = {
  en: "English",
  ta: "Tamil",
  si: "Sinhala",
};

function ProfileEditor({ profile }: { profile: UserProfile }) {
  const auth = useAuth();
  const { colors } = useTheme();
  const [displayName, setDisplayName] = useState(profile.display_name);
  const [language, setLanguage] = useState(profile.preferred_language);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; success: boolean } | null>(null);

  async function save() {
    if (busy) return;
    const name = displayName.trim();
    if (name.length < 1 || name.length > 120) {
      setNotice({ text: "Enter a display name of 1–120 characters.", success: false });
      return;
    }

    setBusy(true);
    setNotice(null);
    try {
      const updated = await auth.updateProfile({ display_name: name, preferred_language: language });
      setDisplayName(updated.display_name);
      setLanguage(updated.preferred_language);
      setNotice({ text: "Profile saved.", success: true });
    } catch (error) {
      setNotice({
        text: error instanceof AuthError ? error.message : "Your profile could not be saved. Please try again.",
        success: false,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Panel>
        <SectionTitle>Account</SectionTitle>
        <Body>{profile.email}</Body>
        <Text style={[styles.label, { color: colors.text }]}>Roles</Text>
        <View style={styles.options}>
          {profile.roles.map((role) => <StatusBadge key={role} label={role[0].toUpperCase() + role.slice(1)} tone="neutral" />)}
        </View>
      </Panel>
      <Panel>
        <SectionTitle>Profile preferences</SectionTitle>
        <Text style={[styles.label, { color: colors.text }]}>Display name</Text>
        <TextInput
          accessibilityLabel="Display name"
          value={displayName}
          onChangeText={setDisplayName}
          maxLength={120}
          editable={!busy}
          autoCorrect={false}
          style={[styles.input, { borderColor: colors.border, color: colors.text, backgroundColor: colors.background }]}
        />
        <Text style={[styles.label, { color: colors.text }]}>Preferred language</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="Preferred language" style={styles.options}>
          {languages.map((choice) => {
            const selected = language === choice;
            return (
              <Pressable key={choice} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled: busy }}
                disabled={busy}
                onPress={() => setLanguage(choice)}
                style={({ pressed }) => [
                  styles.choice, {
                    borderColor: selected ? colors.primary : colors.border,
                    backgroundColor: selected ? colors.primaryTint : colors.surface,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}>
                <Text style={{ color: selected ? colors.primary : colors.text, fontWeight: type.semibold }}>
                  {languageLabels[choice]}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {notice && <StatusBadge label={notice.text} tone={notice.success ? "success" : "danger"} />}
        <ActionButton primary title={busy ? "Saving…" : "Save profile"} disabled={busy} onPress={() => { void save(); }} />
      </Panel>
    </>
  );
}

export default function ProfileScreen() {
  const auth = useAuth();
  if (auth.state.phase !== "authenticated") return null;

  return (
    <Screen>
      <ScreenHeading title="Profile" description="Manage your display name, language preference, and account session." />
      <ProfileEditor key={auth.state.profile.id} profile={auth.state.profile} />
      <NavCard href="/settings" title="Settings" summary="Appearance and backend connection" icon="settings" />
      <NavCard href="/about" title="About" summary="Development status and repair scope" icon="about" />
      <ActionButton title="Sign out" onPress={() => { void auth.signOut(); }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: type.body, fontWeight: type.semibold },
  input: {
    minHeight: minimumTouchTarget,
    borderWidth: 1,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    fontSize: type.body,
  },
  options: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  choice: {
    minHeight: minimumTouchTarget, justifyContent: "center", borderWidth: 1, borderRadius: radius.sm,
    paddingHorizontal: space.md, paddingVertical: space.sm,
  },
});
