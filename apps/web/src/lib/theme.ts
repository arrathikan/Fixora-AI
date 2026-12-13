import { brand, elevation, minimumTouchTarget, palettes, radius, space, type } from "@fixora/shared/tokens";

export const themeStorageKey = "fixora-theme";
export const themeChangedEvent = "fixora-theme-change";

function declarations(prefix: string, tokens: Record<string, string | number>, unit = "") {
  return Object.entries(tokens).map(([name, value]) => {
    const key = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    return `--${prefix}-${key}:${typeof value === "number" && unit ? value / 16 : value}${typeof value === "number" ? unit : ""};`;
  }).join("");
}

const light = declarations("fx", palettes.light);
const dark = declarations("fx", palettes.dark);

export const themeStyles = `
  :root {
    ${light}
    ${declarations("brand", brand)}
    ${declarations("space", space, "rem")}
    ${declarations("radius", radius, "rem")}
    ${declarations("type", type, "rem")}
    --control-target: ${minimumTouchTarget / 16}rem;
    --panel-shadow: 0 ${elevation.offset}px ${elevation.blur}px rgb(16 32 57 / ${elevation.opacity});
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) { ${dark} }
  }
  :root[data-theme="dark"] { ${dark} }
`;

export const initializeTheme = `
  try {
    const theme = localStorage.getItem(${JSON.stringify(themeStorageKey)});
    if (theme === "light" || theme === "dark") {
      document.documentElement.dataset.theme = theme;
      document.querySelector('meta[name="color-scheme"]').content = theme;
    }
  } catch {}
`;
