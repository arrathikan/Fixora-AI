import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProviders, useTheme } from "../components/providers";
import { AuthProvider, useAuth } from "../components/auth-provider";

function AppNavigator() {
  const { colors, dark } = useTheme();
  const auth = useAuth();
  return (
    <>
      <StatusBar style={dark ? "light" : "dark"} />
      <Stack screenOptions={{
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.text,
        headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.background },
      }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Protected guard={auth.canAccessWorkspace} redirectTo="(tabs)">
          <Stack.Screen name="live-repair" options={{ title: "Live Repair" }} />
          <Stack.Screen name="settings" options={{ title: "Settings" }} />
          <Stack.Screen name="device/[deviceId]" options={{ title: "Device Passport" }} />
        </Stack.Protected>
        <Stack.Screen name="auth/callback" options={{ title: "Sign in", headerShown: false }} />
        <Stack.Screen name="auth/logout" options={{ title: "Sign out", headerShown: false }} />
        <Stack.Screen name="about" options={{ title: "About" }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AppProviders><AuthProvider><AppNavigator /></AuthProvider></AppProviders>
    </SafeAreaProvider>
  );
}
