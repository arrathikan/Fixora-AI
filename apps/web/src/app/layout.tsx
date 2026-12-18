import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AppShell } from "../components/app-shell";
import { BackendProvider } from "../components/backend";
import { initializeTheme, themeStyles } from "../lib/theme";
import { getViewer } from "../lib/auth/server";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Fixora AI", template: "%s · Fixora AI" },
  description: "A development preview of the Fixora AI repair workspace.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const viewer = await getViewer();
  const shellViewer = viewer.kind === "authenticated"
    ? { signedIn: true, displayName: viewer.profile.display_name, roles: viewer.profile.roles, csrf: viewer.csrf }
    : { signedIn: false, roles: [], csrf: "csrf" in viewer ? viewer.csrf : null };
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light dark" suppressHydrationWarning />
        <script dangerouslySetInnerHTML={{ __html: initializeTheme }} />
        <style>{themeStyles}</style>
      </head>
      <body>
        <BackendProvider><AppShell viewer={shellViewer}>{children}</AppShell></BackendProvider>
      </body>
    </html>
  );
}
