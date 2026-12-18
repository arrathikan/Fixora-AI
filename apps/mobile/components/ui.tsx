import { describeHealth } from "@fixora/shared/health";
import { brand, elevation, minimumTouchTarget, radius, space, type } from "@fixora/shared/tokens";
import { Link, type Href } from "expo-router";
import { SymbolView } from "expo-symbols";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, type ColorValue } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useBackend, useTheme } from "./providers";

const icons = {
  home: { ios: "house", android: "home" },
  devices: { ios: "laptopcomputer", android: "devices" },
  history: { ios: "clock.arrow.circlepath", android: "history" },
  profile: { ios: "person.crop.circle", android: "account_circle" },
  live: { ios: "video", android: "videocam" },
  settings: { ios: "gearshape", android: "settings" },
  about: { ios: "info.circle", android: "info" },
  shield: { ios: "checkmark.shield", android: "verified_user" },
  arrow: { ios: "chevron.right", android: "chevron_right" },
} satisfies Record<string, ComponentProps<typeof SymbolView>["name"]>;

export function Icon({ name, color, size = 22 }: { name: keyof typeof icons; color: ColorValue; size?: number }) {
  return <SymbolView name={icons[name]} tintColor={color} size={size} accessible={false} />;
}

export function Screen({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]} edges={["left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function ScreenHeading({ title, description }: { title: string; description: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.heading}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{title}</Text>
      <Body>{description}</Body>
    </View>
  );
}

export function Body({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return <Text style={[styles.body, { color: colors.muted }]}>{children}</Text>;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.text }]}>{children}</Text>;
}

export function Panel({ children }: { children: ReactNode }) {
  const { colors, dark } = useTheme();
  return (
    <View style={[
      styles.panel,
      { backgroundColor: colors.surface, borderColor: colors.border },
      !dark && styles.shadow,
    ]}>
      {children}
    </View>
  );
}

export function StatusBadge({ label, tone = "warning" }: {
  label: string;
  tone?: "success" | "warning" | "danger" | "neutral";
}) {
  const { colors } = useTheme();
  const foreground = tone === "neutral" ? colors.muted : colors[tone];
  const background = tone === "neutral" ? colors.subtle : colors[`${tone}Tint`];
  return (
    <View style={[styles.badge, { backgroundColor: background }]}>
      <View style={[styles.dot, { backgroundColor: foreground }]} />
      <Text accessibilityLiveRegion="polite" style={[styles.badgeLabel, { color: foreground }]}>{label}</Text>
    </View>
  );
}

export function BackendBadge() {
  const { status } = useBackend();
  const tone = { online: "success", unavailable: "danger", unconfigured: "warning", checking: "neutral" } as const;
  return <StatusBadge label={describeHealth(status).label} tone={tone[status.state]} />;
}

export function ActionButton({ title, onPress, disabled, primary = false }: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionButton,
        { borderColor: primary ? colors.primary : colors.border, backgroundColor: primary ? colors.primary : colors.subtle, opacity: pressed || disabled ? 0.65 : 1 },
      ]}
    >
      <Text style={[styles.actionLabel, { color: primary ? colors.primaryText : colors.text }]}>{title}</Text>
    </Pressable>
  );
}

export function NavCard({ href, title, summary, icon }: {
  href: Href;
  title: string;
  summary: string;
  icon: keyof typeof icons;
}) {
  const { colors } = useTheme();
  return (
    <Link href={href} asChild>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={title}
        accessibilityHint={summary}
        style={({ pressed }) => [
          styles.navCard,
          { backgroundColor: pressed ? colors.subtle : colors.surface, borderColor: colors.border },
        ]}
      >
        <View style={[styles.tile, { backgroundColor: colors.primaryTint }]}>
          <Icon name={icon} color={colors.primary} size={20} />
        </View>
        <View style={styles.navCardCopy}>
          <Text style={[styles.navCardTitle, { color: colors.text }]}>{title}</Text>
          <Body>{summary}</Body>
        </View>
        <Icon name="arrow" color={colors.muted} size={17} />
      </Pressable>
    </Link>
  );
}

export function HeroButton({ href, title }: { href: Href; title: string }) {
  return (
    <Link href={href} asChild>
      <Pressable
        accessibilityRole="link"
        style={({ pressed }) => [styles.heroButton, { opacity: pressed ? 0.8 : 1 }]}
      >
        <Icon name="live" color={brand.navy} size={19} />
        <Text style={[styles.actionLabel, { color: brand.navy }]}>{title}</Text>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { width: "100%", maxWidth: 620, alignSelf: "center", padding: space.lg, gap: space.xl },
  heading: { gap: space.sm },
  title: { fontSize: type.title, fontWeight: type.bold, letterSpacing: -1 },
  body: { fontSize: type.body, lineHeight: 24 },
  sectionTitle: { fontSize: type.heading, fontWeight: type.bold },
  panel: { borderRadius: radius.lg, borderWidth: 1, padding: space.lg, gap: space.md },
  shadow: {
    shadowColor: elevation.color,
    shadowOffset: { width: 0, height: elevation.offset },
    shadowOpacity: elevation.opacity,
    shadowRadius: elevation.blur,
    elevation: 1,
  },
  badge: {
    flexDirection: "row", alignSelf: "flex-start", alignItems: "center", gap: space.sm,
    borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: space.xs,
  },
  dot: { width: 6, height: 6, borderRadius: radius.pill },
  badgeLabel: { fontSize: type.small, fontWeight: type.semibold },
  actionButton: {
    minHeight: minimumTouchTarget, alignSelf: "flex-start", justifyContent: "center",
    paddingHorizontal: space.lg, paddingVertical: space.sm, borderWidth: 1, borderRadius: radius.sm,
  },
  actionLabel: { fontSize: type.small, fontWeight: type.bold },
  navCard: {
    flexDirection: "row", alignItems: "center", minHeight: minimumTouchTarget,
    padding: space.md, gap: space.md, borderRadius: radius.md, borderWidth: 1,
  },
  navCardCopy: { flex: 1, gap: space.xs },
  navCardTitle: { fontSize: type.body, fontWeight: type.bold },
  tile: { width: 42, height: 42, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
  heroButton: {
    minHeight: minimumTouchTarget, flexDirection: "row", alignItems: "center", justifyContent: "center",
    alignSelf: "flex-start", paddingHorizontal: space.lg, paddingVertical: space.sm, gap: space.sm,
    borderRadius: radius.sm, backgroundColor: brand.teal,
  },
});
