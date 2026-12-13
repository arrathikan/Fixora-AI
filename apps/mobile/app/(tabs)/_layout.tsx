import { Tabs } from "expo-router";
import { minimumTouchTarget, type } from "@fixora/shared/tokens";
import { useTheme } from "../../components/providers";
import { Icon } from "../../components/ui";

export default function TabLayout() {
  const { colors } = useTheme();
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
    </Tabs>
  );
}
