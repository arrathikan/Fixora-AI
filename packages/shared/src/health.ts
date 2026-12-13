export type HealthResult =
  | { state: "online"; service: string; requestId: string }
  | { state: "unconfigured" }
  | { state: "unavailable"; reason: "timeout" | "network" | "response" };

export type BackendStatus = HealthResult | { state: "checking" };

type HealthOptions = { signal?: AbortSignal; timeoutMs?: number };

function getHealthUrl(apiBaseUrl: string | undefined) {
  if (!apiBaseUrl) return null;

  try {
    const url = new URL(apiBaseUrl);
    if (
      !["http:", "https:"].includes(url.protocol) || !url.hostname ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/"
    ) {
      return null;
    }
    return new URL("/api/v1/health", url).href;
  } catch {
    return null;
  }
}

function readHealth(value: unknown): HealthResult {
  if (typeof value !== "object" || value === null || !("data" in value) || !("error" in value)) {
    return { state: "unavailable", reason: "response" };
  }

  const { data, error } = value;
  if (
    error !== null ||
    typeof data !== "object" || data === null ||
    !("status" in data) || data.status !== "ok" ||
    !("service" in data) || typeof data.service !== "string" || !data.service.trim() ||
    !("request_id" in value) || typeof value.request_id !== "string" ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value.request_id)
  ) {
    return { state: "unavailable", reason: "response" };
  }

  return { state: "online", service: data.service, requestId: value.request_id };
}

export async function fetchHealth(
  apiBaseUrl: string | undefined,
  { signal, timeoutMs = 5000 }: HealthOptions = {},
): Promise<HealthResult> {
  const url = getHealthUrl(apiBaseUrl);
  if (!url) return { state: "unconfigured" };

  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) return { state: "unavailable", reason: "response" };
    try {
      return readHealth(await response.json());
    } catch (error) {
      if (controller.signal.aborted) throw error;
      return { state: "unavailable", reason: "response" };
    }
  } catch {
    return { state: "unavailable", reason: timedOut ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export function describeHealth(status: BackendStatus): { label: string; detail: string } {
  switch (status.state) {
    case "checking":
      return { label: "Checking API", detail: "Checking application availability." };
    case "online":
      return { label: "API connected", detail: `${status.service} responded to the health check.` };
    case "unconfigured":
      return { label: "API not configured", detail: "Set a valid API base URL and restart the app." };
    case "unavailable":
      return {
        label: "API unavailable",
        detail: {
          timeout: "The health check timed out. Try again.",
          network: "The app could not reach the backend. Check the address and network.",
          response: "The backend returned an unexpected health response.",
        }[status.reason],
      };
  }
}
