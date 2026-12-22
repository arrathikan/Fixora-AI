import {
  decodeLiveSession, decodeLiveSessions, decodeLiveTicket, type LiveSessionCreate,
} from "@fixora/shared/live";
import { isUuid } from "@fixora/shared/passport";
import { AuthError } from "./auth-contracts.ts";

export type LiveRequest = { method?: "GET" | "POST"; body?: LiveSessionCreate };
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
