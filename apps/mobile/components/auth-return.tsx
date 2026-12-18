import { Redirect } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { useAuth } from "./auth-provider";
import { useTheme } from "./providers";
import { Body } from "./ui";

export function AuthReturn() {
  const auth = useAuth();
  const { colors } = useTheme();
  if (auth.state.phase === "loading" || auth.state.busy !== null) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.primary} />
        <Body>Finishing your account session…</Body>
      </View>
    );
  }
  return <Redirect href={auth.canAccessWorkspace ? "/" : "/login"} />;
}
