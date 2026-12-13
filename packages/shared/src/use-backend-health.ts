import { useEffect, useState } from "react";
import { fetchHealth, type BackendStatus } from "./health.ts";

export function useBackendHealth(apiBaseUrl: string | undefined) {
  const [status, setStatus] = useState<BackendStatus>({ state: "checking" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void fetchHealth(apiBaseUrl, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setStatus(result);
    });
    return () => controller.abort();
  }, [apiBaseUrl, attempt]);

  function retry() {
    setStatus({ state: "checking" });
    setAttempt((current) => current + 1);
  }

  return { status, retry };
}
