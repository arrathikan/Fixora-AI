import { categories, isUuid } from "@fixora/shared/passport";
import { isLanguage } from "./auth/profile.ts";

export const maxUpload = 6 * 1024 * 1024;
export const kinds = ["manual", "service", "troubleshooting", "maintenance", "specification", "error_codes", "diagram", "safety", "parts", "technician"];
export const sources = ["manufacturer", "technician", "third_party"];
export const risks = ["information", "maintenance", "professional", "restricted"];
export const pageSize = 20;

type Operation = {
  path: string;
  method: "GET" | "POST";
  body?: object;
  admin: boolean;
  image?: boolean;
};

function text(value: unknown, limit = 256): value is string {
  return typeof value === "string" && Boolean(value.trim()) && value.length <= limit;
}

export function sourceLink(raw: unknown) {
  if (!text(raw, 512) || /[\\\s]/.test(raw) || !/^https:\/\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.port && !url.search && !url.hash && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function parseKnowledgeOperation(input: unknown): Operation | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const fields = input as Record<string, unknown>;
  const { operation, id } = fields;
  const base = "/api/v1/admin/knowledge/documents";
  if (operation === "search") {
    const { device_id, query, language, error_code } = fields;
    if (!isUuid(device_id) || !text(query, 512) || !/[\p{L}\p{N}_]/u.test(query) || /[\x00-\x1f\x7f]/.test(query) || !isLanguage(language) ||
      (error_code !== undefined && (typeof error_code !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9./:_+-]{0,39}$/.test(error_code)))) return null;
    return { path: "/api/v1/knowledge/search", method: "POST", admin: false,
      body: { device_id, query: query.trim(), language, ...(error_code ? { error_code } : {}) } };
  }
  if (operation === "list") {
    const { offset } = fields;
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000) return null;
    return { path: `${base}?limit=${pageSize}&offset=${offset}`, method: "GET", admin: true };
  }
  if (operation === "upload") {
    const { title, kind, manufacturer, category, model, variant, compatible_models, language, region, version,
      publication_date, source_url, source_type, license, permission_confirmed, filename, content_base64 } = fields;
    if (![title, manufacturer, model, region, version].every(item => text(item, 120)) ||
      !text(manufacturer, 100) || !categories.some(item => item === category) ||
      (source_type === "manufacturer" && !source_url) || !text(license, 2000) || permission_confirmed !== true || !isLanguage(language) ||
      typeof kind !== "string" || !kinds.includes(kind) || typeof source_type !== "string" || !sources.includes(source_type) ||
      (variant !== undefined && !text(variant, 120)) || (source_url !== undefined && !sourceLink(source_url)) ||
      (publication_date !== undefined && (typeof publication_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(publication_date))) ||
      (compatible_models !== undefined && (!Array.isArray(compatible_models) || compatible_models.length > 64 ||
        !compatible_models.every(item => text(item, 120)))) ||
      !text(filename, 180) || !/^[\p{L}\p{N}_ .()-]+$/u.test(filename) || filename.includes("..") || filename.startsWith(".") || /[/\\\u0000-\u001f]/.test(filename) || !/\.(pdf|docx|md|markdown|json|csv)$/i.test(filename) ||
      !text(content_base64, maxUpload / 3 * 4) || content_base64.length % 4 !== 0 ||
      /[^A-Za-z0-9+/]/.test(content_base64.replace(/={1,2}$/, ""))) return null;
    return { path: base, admin: true, method: "POST", body: { title, kind, manufacturer, category, model, variant,
      compatible_models, language, region, version, publication_date, source_url, source_type, license,
      permission_confirmed, filename, content_base64 } };
  }
  if (!isUuid(id)) return null;
  if (operation === "figure" || operation === "admin_figure") {
    const admin = operation === "admin_figure";
    return { path: `/api/v1/${admin ? "admin/" : ""}knowledge/figures/${id}`, method: "GET", admin, image: true };
  }
  const path = `${base}/${id}`;
  if (operation === "read") return { path, method: "GET", admin: true };
  if (operation === "publish" || operation === "archive" || operation === "reindex") {
    return { path: `${path}/${operation}`, method: "POST", body: {}, admin: true };
  }
  if (operation !== "review") return null;
  const { decision, risk, notes, warning, approved_chunk_ids } = fields;
  if ((decision !== "approve" && decision !== "reject") || typeof risk !== "string" || !risks.includes(risk) ||
    !text(notes, 2000) || (warning !== undefined && (!text(warning, 1000) || warning.trim().length < 3)) ||
    !Array.isArray(approved_chunk_ids) || approved_chunk_ids.length > 256 || !approved_chunk_ids.every(isUuid) ||
    new Set(approved_chunk_ids).size !== approved_chunk_ids.length ||
    (decision === "approve") !== (approved_chunk_ids.length > 0) ||
    (decision === "approve" && risk === "maintenance" && !warning)) return null;
  return { path: `${path}/review`, method: "POST", admin: true, body: { decision, risk, notes, warning, approved_chunk_ids } };
}

// Enforce the wire limit even for chunked requests without Content-Length.
export async function boundedBytes(message: Request | Response, limit: number) {
  if (!message.body || Number(message.headers.get("content-length")) > limit) return null;
  const reader = message.body.getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

export function validPng(bytes: Uint8Array | null): bytes is Uint8Array {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  return Boolean(bytes && bytes.length > 8 && signature.every((value, index) => bytes[index] === value));
}

export function knowledgeLimit() {
  const windows = new Map<string, { until: number; count: number }>();
  return (subject: string, now = Date.now()) => {
    const window = windows.get(subject);
    if (window && window.until > now) return ++window.count <= 60;
    for (const [key, item] of windows) if (item.until <= now) windows.delete(key);
    if (windows.size >= 4000) return false;
    windows.set(subject, { until: now + 60_000, count: 1 });
    return true;
  };
}
