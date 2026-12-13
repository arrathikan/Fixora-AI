"use client";

import { describeHealth, type BackendStatus } from "@fixora/shared/health";
import { useBackendHealth } from "@fixora/shared/use-backend-health";
import { RefreshCw, Server } from "lucide-react";
import Link from "next/link";
import { createContext, useContext, type ReactNode } from "react";

const BackendContext = createContext<{ status: BackendStatus; retry: () => void } | null>(null);

export function BackendProvider({ children }: { children: ReactNode }) {
  const state = useBackendHealth(process.env.NEXT_PUBLIC_API_BASE_URL);
  return <BackendContext.Provider value={state}>{children}</BackendContext.Provider>;
}

function useBackend() {
  const state = useContext(BackendContext);
  if (!state) throw new Error("BackendProvider is required");
  return state;
}

export function BackendIndicator() {
  const { status } = useBackend();
  return (
    <div role="status">
      <Link href="/settings#backend" className="backend-indicator" data-state={status.state}>
        <span className="status-dot" aria-hidden="true" />
        {describeHealth(status).label}
      </Link>
    </div>
  );
}

export function BackendPanel() {
  const { status, retry } = useBackend();
  const { label, detail } = describeHealth(status);
  return (
    <section className="panel settings-panel" id="backend" aria-labelledby="backend-title">
      <span className="icon-tile"><Server aria-hidden="true" size={20} /></span>
      <div className="min-w-0">
        <h2 id="backend-title">Backend connection</h2>
        <p className="muted" role="status"><strong>{label}.</strong> {detail}</p>
      </div>
      <button type="button" className="button button-outline" onClick={retry} disabled={status.state === "checking"}>
        <RefreshCw size={16} aria-hidden="true" /> Check again
      </button>
    </section>
  );
}
