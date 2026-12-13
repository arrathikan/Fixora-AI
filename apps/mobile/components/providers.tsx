import { useBackendHealth } from "@fixora/shared/use-backend-health";
import { palettes, type ColorPalette, type ThemeMode } from "@fixora/shared/tokens";
import { createContext, useContext, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";

type Theme = {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  colors: ColorPalette;
  dark: boolean;
};

const ThemeContext = createContext<Theme | null>(null);
const BackendContext = createContext<ReturnType<typeof useBackendHealth> | null>(null);

export function AppProviders({ children }: { children: ReactNode }) {
  const appearance = useColorScheme();
  const [mode, setMode] = useState<ThemeMode>("system");
  const dark = mode === "dark" || (mode === "system" && appearance === "dark");
  const backend = useBackendHealth(process.env.EXPO_PUBLIC_API_BASE_URL);

  return (
    <ThemeContext.Provider value={{ mode, setMode, dark, colors: dark ? palettes.dark : palettes.light }}>
      <BackendContext.Provider value={backend}>{children}</BackendContext.Provider>
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error("AppProviders is required");
  return theme;
}

export function useBackend() {
  const backend = useContext(BackendContext);
  if (!backend) throw new Error("AppProviders is required");
  return backend;
}
