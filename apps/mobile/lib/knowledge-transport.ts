import { isUuid } from "@fixora/shared/passport";
import { AuthError } from "./auth-contracts.ts";
import type { LiveRequest } from "./live-api.ts";

type NativeFetch = typeof import("expo/fetch").fetch;
const figures = "/api/v1/knowledge/figures/";
export const maxFigureBytes = 2 * 1024 * 1024;

// Use Expo's native redirect handling so an authorization header can only reach the API.
export async function requestKnowledge(send: NativeFetch, origin: string, token: string, path: string, options?: LiveRequest) {
  const image = path.startsWith(figures) && isUuid(path.slice(figures.length)) && options?.method === "GET" && !options.body;
  const search = path === "/api/v1/knowledge/search" && options?.method === "POST" && options.body && "query" in options.body;
  if (!image && !search) throw new AuthError("Invalid knowledge request.");
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timer = setTimeout(cancel, 15000);
  options?.signal?.addEventListener("abort", cancel);
  try {
    if (options?.signal?.aborted) throw new AuthError("Request cancelled.");
    const url = origin + path;
    const response = await send(url, {
      method: options?.method, signal: controller.signal, redirect: "error", credentials: "omit",
      headers: {
        Authorization: "Bearer " + token, Accept: image ? "image/png" : "application/json",
        "Cache-Control": "no-store, no-cache", Pragma: "no-cache",
        ...(search ? { "Content-Type": "application/json" } : {}),
      },
      ...(search ? { body: JSON.stringify(options.body) } : {}),
    });
    if (response.status !== 200 || response.redirected || response.url !== url) {
      throw new AuthError("Knowledge is unavailable.", response.status);
    }
    const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (mime !== (image ? "image/png" : "application/json")) throw new AuthError("Invalid knowledge response.");
    if (!image) return await response.json();
    const length = Number(response.headers.get("content-length"));
    if (!response.headers.get("cache-control")?.toLowerCase().split(",").some(value => value.trim() === "no-store")) {
      throw new AuthError("The diagram must be served privately.");
    }
    if (!Number.isSafeInteger(length) || length < 45 || length > maxFigureBytes) throw new AuthError("Invalid diagram size.");
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== length) throw new AuthError("Incomplete diagram.");
    return bytes;
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener("abort", cancel);
  }
}
