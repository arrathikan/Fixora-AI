import { isUuid } from "./passport.ts";

export type KnowledgeFigure = { id: string; caption: string; page: number | null };
export type Citation = {
  document_id: string;
  version_id: string;
  chunk_id: string;
  title: string;
  manufacturer: string;
  model: string;
  section: string;
  page_start: number | null;
  page_end: number | null;
  version: string;
  source_url: string | null;
  verified: true;
  excerpt: string;
  risk: "information" | "maintenance";
  warning: string | null;
  figures: KnowledgeFigure[];
};
export type KnowledgeResult = {
  status: "grounded" | "unsupported_device" | "insufficient_evidence" | "safety_stop" | "unavailable" | "confirm_code";
  message: string;
  manufacturer: string;
  model: string;
  answer: string | null;
  citations: Citation[];
};

function invalid(): never { throw new Error("Invalid repair knowledge response."); }
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function text(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length <= limit && Boolean(value.trim()) &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value);
}
function page(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isSafeInteger(value) && value > 0);
}
function source(value: unknown): string | null {
  if (value === null) return null;
  if (!text(value, 2048) || !/^https:\/\//i.test(value)) return invalid();
  const url = new URL(value);
  if (url.username || url.password || !url.hostname) return invalid();
  return value;
}
function figure(value: unknown): KnowledgeFigure {
  if (!record(value) || !isUuid(value.id) || (value.caption !== "" && !text(value.caption, 1024)) || !page(value.page)) return invalid();
  return { id: value.id, caption: value.caption, page: value.page };
}
function citation(value: unknown, manufacturer: string, model: string): Citation {
  if (!record(value) || !isUuid(value.document_id) || !isUuid(value.version_id) || !isUuid(value.chunk_id) ||
    value.manufacturer !== manufacturer || value.model !== model || value.verified !== true ||
    !text(value.title, 512) || (value.section !== "" && !text(value.section, 1024)) || !text(value.version, 256) ||
    !page(value.page_start) || !page(value.page_end) ||
    (value.page_end !== null && (value.page_start === null || value.page_end < value.page_start)) ||
    !text(value.excerpt, 16000) || (value.risk !== "information" && value.risk !== "maintenance") ||
    (value.risk === "maintenance" && value.warning === null) ||
    (value.warning !== null && !text(value.warning, 5200)) ||
    !Array.isArray(value.figures) || value.figures.length > 16) return invalid();
  const figures = value.figures.map(figure);
  if (new Set(figures.map(item => item.id)).size !== figures.length) return invalid();
  return {
    document_id: value.document_id, version_id: value.version_id, chunk_id: value.chunk_id,
    title: value.title, manufacturer, model, section: value.section, version: value.version,
    page_start: value.page_start, page_end: value.page_end, source_url: source(value.source_url),
    verified: true, excerpt: value.excerpt, risk: value.risk, warning: value.warning,
    figures,
  };
}

/** Both gateway and REST callers pass only the result object. Never infer evidence from an answer. */
export function decodeKnowledgeResult(value: unknown): KnowledgeResult {
  if (!record(value) || !text(value.message, 2000) || !text(value.manufacturer, 200) || !text(value.model, 240) ||
    !Array.isArray(value.citations) || value.citations.length > 10 ||
    (value.answer !== null && !text(value.answer, 32000))) return invalid();
  const { status, message, manufacturer, model, answer } = value;
  if (status === "grounded") {
    if (!value.citations.length) return invalid();
  } else {
    if (status !== "unsupported_device" && status !== "insufficient_evidence" && status !== "safety_stop" &&
      status !== "unavailable" && status !== "confirm_code") return invalid();
    if (answer !== null || value.citations.length) return invalid();
  }
  const citations = value.citations.map(item => citation(item, manufacturer, model));
  if (answer !== null && !citations.some(item => item.excerpt === answer)) return invalid();
  if (new Set(citations.map(item => item.chunk_id)).size !== citations.length) return invalid();
  return { status, message, manufacturer, model, answer, citations };
}
