import type { Metadata } from "next";
import { BackendPanel } from "../../components/backend";
import { ThemeSettings } from "../../components/theme-settings";
import { PageHeading } from "../../components/ui";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <div className="page-content">
      <PageHeading title="Settings" description="Set the workspace appearance and troubleshoot the backend connection." />
      <div className="stack">
        <ThemeSettings />
        <BackendPanel />
      </div>
    </div>
  );
}
