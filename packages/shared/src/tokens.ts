export const palettes = {
  light: {
    background: "#f5f7fb",
    surface: "#ffffff",
    subtle: "#f4f7fc",
    text: "#102039",
    muted: "#4b5b70",
    border: "#d9e2eb",
    primary: "#08736d",
    primaryText: "#ffffff",
    primaryTint: "#e1f3ef",
    success: "#096651",
    successTint: "#e3f5ee",
    warning: "#825515",
    warningTint: "#fff2db",
    danger: "#a32d37",
    dangerTint: "#fdecf0",
    focus: "#08736d",
  },
  dark: {
    background: "#0b1323",
    surface: "#131f32",
    subtle: "#17263b",
    text: "#f2f7fd",
    muted: "#aebed1",
    border: "#30415a",
    primary: "#62e4d3",
    primaryText: "#082523",
    primaryTint: "#163a3c",
    success: "#87e5bd",
    successTint: "#14382f",
    warning: "#f6ca80",
    warningTint: "#3c2e1c",
    danger: "#ffa9b5",
    dangerTint: "#42242f",
    focus: "#62e4d3",
  },
} as const;

export const brand = { navy: "#0c1b31", teal: "#6cf1df", white: "#f7fbff", ice: "#c2d5e5" };
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, section: 40 };
export const radius = { sm: 8, md: 12, lg: 18, xl: 24, pill: 999 };
export const type = {
  display: 44,
  title: 32,
  heading: 20,
  body: 16,
  small: 14,
  label: 12,
  regular: "400",
  medium: "500",
  semibold: "600",
  bold: "700",
} as const;
export const elevation = { offset: 5, blur: 16, opacity: 0.08, color: "#102039" };
export const minimumTouchTarget = 44;

export const themeModes = ["system", "light", "dark"] as const;
export type ThemeMode = (typeof themeModes)[number];
export type ColorPalette = { [Key in keyof typeof palettes.light]: string };
