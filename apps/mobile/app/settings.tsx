import { describeHealth } from "@fixora/shared/health";
import { minimumTouchTarget, radius, space, themeModes, type } from "@fixora/shared/tokens";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useBackend, useTheme } from "../components/providers";
import { ActionButton, BackendBadge, Body, Panel, Screen, ScreenHeading, SectionTitle } from "../components/ui";

export default function SettingsScreen() {
  const { colors, mode, setMode } = useTheme();
  const { status, retry } = useBackend();

  return (
    <Screen>
      <ScreenHeading title="Settings" description="Choose the appearance and check the backend connection." />
      <Panel>
        <SectionTitle>Appearance</SectionTitle>
        <Body>Match your system or choose a theme for this session.</Body>
        <View accessibilityRole="radiogroup" accessibilityLabel="Appearance" style={styles.options}>
          {themeModes.map((choice) => {
            const selected = mode === choice;
            return (
              <Pressable
                key={choice}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                onPress={() => setMode(choice)}
                style={({ pressed }) => [
                  styles.choice,
                  {
                    borderColor: selected ? colors.primary : colors.border,
                    backgroundColor: selected ? colors.primaryTint : colors.surface,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Text style={{ color: selected ? colors.primary : colors.text, fontWeight: type.semibold }}>
                  {choice[0].toUpperCase() + choice.slice(1)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Panel>
      <Panel>
        <SectionTitle>Backend connection</SectionTitle>
        <BackendBadge />
        <Body>{describeHealth(status).detail}</Body>
        <ActionButton title="Check again" onPress={retry} disabled={status.state === "checking"} />
      </Panel>
    </Screen>
  );
}

const styles = StyleSheet.create({
  options: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  choice: {
    minHeight: minimumTouchTarget, justifyContent: "center", borderWidth: 1, borderRadius: radius.sm,
    paddingHorizontal: space.md, paddingVertical: space.sm,
  },
});
