import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AppShell } from "../components/app-shell";
import { BackendProvider } from "../components/backend";
import { initializeTheme, themeStyles } from "../lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Fixora AI", template: "%s · Fixora AI" },
  description: "A development preview of the Fixora AI repair workspace.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light dark" suppressHydrationWarning />
        <script dangerouslySetInnerHTML={{ __html: initializeTheme }} />
        <style>{themeStyles}</style>
      </head>
      <body>
        <BackendProvider><AppShell>{children}</AppShell></BackendProvider>
      </body>
    </html>
  );
}
