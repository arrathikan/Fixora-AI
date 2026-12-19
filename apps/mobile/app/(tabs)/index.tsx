import { features } from "@fixora/shared/features";
import { brand, radius, space, type } from "@fixora/shared/tokens";
import { StyleSheet, Text, View } from "react-native";
import { BackendBadge, HeroButton, Icon, NavCard, Screen, SectionTitle, StatusBadge } from "../../components/ui";
import { useAuth } from "../../components/auth-provider";

export default function HomeScreen() {
  const auth = useAuth();
  return (
    <Screen>
      <View style={styles.hero}>
        <Icon name="shield" color={brand.teal} size={32} />
        <Text accessibilityRole="header" style={styles.title}>
          Repair smarter.{"\n"}<Text style={styles.accent}>See the next step.</Text>
        </Text>
        <Text style={styles.description}>A repair copilot in development for guided troubleshooting and visible step checks.</Text>
        <HeroButton href={auth.canAccessWorkspace ? "/my-devices" : "/login"} title={auth.canAccessWorkspace ? "My Devices" : "Sign in to start"} />
      </View>
      <View style={styles.badges}>
        <StatusBadge label="Development preview" />
        <BackendBadge />
      </View>
      <View style={styles.links}>
        <SectionTitle>Device workspace</SectionTitle>
        <NavCard href={auth.canAccessWorkspace ? "/live-repair" : "/login"} title="Fixora Live" summary="Start secure camera and microphone communication for a registered device." icon="live" />
        <NavCard href={auth.canAccessWorkspace ? "/my-devices" : "/login"} title="My Devices" summary={features["my-devices"].summary} icon="devices" />
        <NavCard href={auth.canAccessWorkspace ? "/repair-history" : "/login"} title="Repair History" summary={features["repair-history"].summary} icon="history" />
        <NavCard href="/about" title="About Fixora AI" summary="Development status and repair scope" icon="about" />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { padding: space.xl, backgroundColor: brand.navy, borderRadius: radius.xl, gap: space.lg },
  title: { color: brand.white, fontSize: type.display - 4, fontWeight: type.bold, letterSpacing: -1.6 },
  accent: { color: brand.teal },
  description: { color: brand.ice, fontSize: type.body, lineHeight: 24 },
  links: { gap: space.md },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
