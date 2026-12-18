import { Tabs } from "expo-router";
import { minimumTouchTarget, type } from "@fixora/shared/tokens";
import { useTheme } from "../../components/providers";
import { Icon } from "../../components/ui";
import { useAuth } from "../../components/auth-provider";

export default function TabLayout() {
  const { colors } = useTheme();
  const auth = useAuth();
  return (
    <Tabs screenOptions={{
      headerStyle: { backgroundColor: colors.surface },
      headerTintColor: colors.text,
      headerShadowVisible: false,
      tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
      tabBarItemStyle: { minHeight: minimumTouchTarget },
      tabBarActiveTintColor: colors.primary,
      tabBarInactiveTintColor: colors.muted,
      tabBarLabelStyle: { fontSize: type.label, fontWeight: type.semibold },
    }}>
      <Tabs.Screen name="index" options={{
        title: "Home",
        headerTitle: "Fixora AI",
        tabBarIcon: ({ color, size }) => <Icon name="home" color={color} size={size} />,
      }} />
      <Tabs.Protected guard={auth.canAccessWorkspace} redirectTo="login">
        <Tabs.Screen name="my-devices" options={{
          title: "My Devices",
          tabBarLabel: "Devices",
          tabBarIcon: ({ color, size }) => <Icon name="devices" color={color} size={size} />,
        }} />
        <Tabs.Screen name="repair-history" options={{
          title: "Repair History",
          tabBarLabel: "History",
          tabBarIcon: ({ color, size }) => <Icon name="history" color={color} size={size} />,
        }} />
        <Tabs.Screen name="profile" options={{
          title: "Profile",
          tabBarIcon: ({ color, size }) => <Icon name="profile" color={color} size={size} />,
        }} />
      </Tabs.Protected>
      <Tabs.Protected guard={!auth.canAccessWorkspace} redirectTo="index">
        <Tabs.Screen name="login" options={{
          title: "Sign in",
          tabBarIcon: ({ color, size }) => <Icon name="profile" color={color} size={size} />,
        }} />
      </Tabs.Protected>
    </Tabs>
  );
}
