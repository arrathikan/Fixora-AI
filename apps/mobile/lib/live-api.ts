import {
  decodeLiveSession, decodeLiveSessions, decodeLiveTicket, isLiveLanguage, type LiveLanguage, type LiveSessionCreate,
} from "@fixora/shared/live";
import { isUuid } from "@fixora/shared/passport";
import { decodeKnowledgeResult } from "@fixora/shared/knowledge";
import { maxFigureBytes } from "./knowledge-transport.ts";
import { AuthError } from "./auth-contracts.ts";

type Question = { device_id: string; language: LiveLanguage; query: string; error_code?: string };
export type LiveRequest = { method?: "GET" | "POST"; body?: LiveSessionCreate | Question; signal?: AbortSignal };
type Request = (path: string, options?: LiveRequest) => Promise<unknown>;
const root = "/api/v1/live/sessions";
function path(id: string) {
  if (!isUuid(id)) throw new AuthError("Invalid live session identifier.");
  return `${root}/${id}`;
}

export function createLiveApi(request: Request) {
  async function change(id: string, action: "pause" | "resume" | "end") {
    const session = decodeLiveSession(await request(`${path(id)}/${action}`, { method: "POST" }));
    if (session.id !== id) throw new AuthError("The live service returned a different session.");
    return session;
  }
  return {
    async searchKnowledge(deviceId: string, language: LiveLanguage, question: string, code: string, signal: AbortSignal) {
      const query = question.trim();
      const error_code = code.trim();
      if (!isUuid(deviceId) || !isLiveLanguage(language) || !query || query.length > 512 ||
        (error_code && !/^[a-zA-Z0-9][a-zA-Z0-9./:_+-]{0,39}$/.test(error_code))) {
        throw new AuthError("Check the question and exact error code.");
      }
      const body = { device_id: deviceId, query, language, ...(error_code ? { error_code } : {}) };
      const result = await request("/api/v1/knowledge/search", { method: "POST", body, signal });
      if (!result || typeof result !== "object" || !("data" in result) || !("error" in result) || result.error !== null) {
        throw new AuthError("The knowledge service returned an invalid response.");
      }
      return decodeKnowledgeResult(result.data);
    },
    async figure(id: string, signal: AbortSignal) {
      if (!isUuid(id)) throw new AuthError("Invalid figure identifier.");
      const bytes = await request(`/api/v1/knowledge/figures/${id}`, { method: "GET", signal });
      if (!(bytes instanceof ArrayBuffer)) throw new AuthError("The diagram is unavailable.");
      return decodeFigure(bytes);
    },
    async create(body: LiveSessionCreate) {
      const result = decodeLiveSession(await request(root, { method: "POST", body }));
      if (result.device_id !== body.device_id) throw new AuthError("The live service returned a different device.");
      if (Boolean(result.ai_consent) !== Boolean(body.ai_consent) || (body.ai_consent && body.ai_language && result.ai_language !== body.ai_language)) {
        throw new AuthError("The live service returned different AI consent or language settings.");
      }
      return result;
    },
    async list(offset = 0, deviceId?: string) {
      if (!Number.isSafeInteger(offset) || offset < 0 || (deviceId !== undefined && !isUuid(deviceId))) {
        throw new AuthError("Invalid live session selection.");
      }
      const params = new URLSearchParams({ offset: String(offset), limit: "20" });
      if (deviceId) params.set("device_id", deviceId);
      const result = decodeLiveSessions(await request(`${root}?${params}`));
      if (result.offset !== offset || (deviceId && result.items.some(item => item.device_id !== deviceId))) {
        throw new AuthError("The live service returned an unexpected history page.");
      }
      return result;
    },
    async get(id: string) {
      const session = decodeLiveSession(await request(path(id)));
      if (session.id !== id) throw new AuthError("The live service returned a different session.");
      return session;
    },
    async ticket(id: string) { return decodeLiveTicket(await request(`${path(id)}/connection-ticket`, { method: "POST" })); },
    pause: (id: string) => change(id, "pause"),
    resume: (id: string) => change(id, "resume"),
    end: (id: string) => change(id, "end"),
  };
}

export type LiveApi = ReturnType<typeof createLiveApi>;

// Bound both encoded size and decoded dimensions before passing bytes to the native decoder.
function decodeFigure(buffer: ArrayBuffer) {
  const header = new Uint8Array(buffer);
  const signature = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82];
  if (buffer.byteLength < 45 || buffer.byteLength > maxFigureBytes || signature.some((b, i) => header[i] !== b)) {
    throw new AuthError("Invalid diagram.");
  }
  const view = new DataView(buffer);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (!width || !height || width > 1800 || height > 1800) throw new AuthError("Invalid diagram dimensions.");
  return { buffer, width, height, imageFormat: "png" as const };
}
