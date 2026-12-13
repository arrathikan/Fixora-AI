"use client";

import { themeModes, type ThemeMode } from "@fixora/shared/tokens";
import { Moon, Monitor, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { themeChangedEvent, themeStorageKey } from "../lib/theme";

const modeIcons = { system: Monitor, light: Sun, dark: Moon };

function applyTheme(mode: ThemeMode) {
  const root = document.documentElement;
  if (mode === "system") delete root.dataset.theme;
  else root.dataset.theme = mode;
  document.querySelector('meta[name="color-scheme"]')?.setAttribute(
    "content", mode === "system" ? "light dark" : mode,
  );
}

function updateTheme(mode: ThemeMode) {
  applyTheme(mode);
  try {
    if (mode === "system") localStorage.removeItem(themeStorageKey);
    else localStorage.setItem(themeStorageKey, mode);
  } catch {
    // A blocked storage setting only affects persistence.
  }
  window.dispatchEvent(new Event(themeChangedEvent));
}

function subscribe(notify: () => void) {
  const sync = (event: StorageEvent) => {
    if (event.key !== null && event.key !== themeStorageKey) return;
    const mode = event.newValue;
    applyTheme(mode === "light" || mode === "dark" ? mode : "system");
    notify();
  };
  window.addEventListener("storage", sync);
  window.addEventListener(themeChangedEvent, notify);
  return () => {
    window.removeEventListener("storage", sync);
    window.removeEventListener(themeChangedEvent, notify);
  };
}

function getTheme(): ThemeMode {
  const value = document.documentElement.dataset.theme;
  return value === "dark" || value === "light" ? value : "system";
}

export function ThemeSettings() {
  const theme = useSyncExternalStore(subscribe, getTheme, () => "system");
  return (
    <fieldset className="panel theme-panel">
      <legend>Appearance</legend>
      <p className="muted">Match your system or choose a color theme for this browser.</p>
      <div className="theme-options">
        {themeModes.map((mode) => {
          const Icon = modeIcons[mode];
          return (
            <label key={mode} className="theme-option">
              <input type="radio" name="appearance" value={mode} checked={theme === mode} onChange={() => updateTheme(mode)} />
              <Icon size={18} aria-hidden="true" />
              {mode[0].toUpperCase() + mode.slice(1)}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
