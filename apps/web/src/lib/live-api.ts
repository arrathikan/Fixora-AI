import { isUuid } from "@fixora/shared/passport";
import type { LiveSessionCreate } from "@fixora/shared/live";

export type LiveMutation =
  | { operation: "create"; body: LiveSessionCreate }
  | { operation: "ticket" | "read" | "pause" | "resume"; id: string }
  | { operation: "end"; id: string; reason: "user_ended" | "cancelled" };

export function parseLiveMutation(value: unknown): LiveMutation | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const fields = value as Record<string, unknown>;
  if (fields.operation === "create") {
    if (!isUuid(fields.device_id) || typeof fields.camera_consent !== "boolean" ||
      typeof fields.microphone_consent !== "boolean" || (!fields.camera_consent && !fields.microphone_consent)) return null;
    return {
      operation: "create",
      body: { device_id: fields.device_id, client_platform: "web", camera_consent: fields.camera_consent, microphone_consent: fields.microphone_consent },
    };
  }
  if ((fields.operation === "ticket" || fields.operation === "read" || fields.operation === "pause" || fields.operation === "resume") && isUuid(fields.id)) {
    return { operation: fields.operation, id: fields.id };
  }
  if (fields.operation === "end" && isUuid(fields.id) && (fields.reason === undefined || fields.reason === "user_ended" || fields.reason === "cancelled")) {
    return { operation: "end", id: fields.id, reason: fields.reason ?? "user_ended" };
  }
  return null;
}
