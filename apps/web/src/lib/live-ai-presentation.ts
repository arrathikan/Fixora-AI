export type TranscriptSpeaker = "user" | "assistant";
export type TranscriptEntry = { id: number; speaker: TranscriptSpeaker; text: string; final: boolean };
export type TranscriptState = { entries: TranscriptEntry[]; nextId: number };

export const emptyTranscript: TranscriptState = { entries: [], nextId: 0 };
const maximumEntries = 50;
const maximumEntryLength = 2048;

/** Provider deltas follow WebSocket order. Keep the current conversation only in memory. */
export function appendTranscript(state: TranscriptState, speaker: TranscriptSpeaker, text: string, final: boolean): TranscriptState {
  const index = state.entries.findLastIndex(entry => entry.speaker === speaker && !entry.final);
  if (index >= 0) {
    const entries = state.entries.slice();
    const previous = entries[index];
    entries[index] = { ...previous, text: (previous.text + text).slice(0, maximumEntryLength), final };
    return { ...state, entries };
  }
  if (!text.trim()) return state;
  const entry = { id: state.nextId, speaker, text: text.slice(0, maximumEntryLength), final };
  return { entries: [...state.entries, entry].slice(-maximumEntries), nextId: state.nextId + 1 };
}

export function interruptTranscript(state: TranscriptState): TranscriptState {
  return { ...state, entries: state.entries.filter(entry => entry.speaker !== "assistant" || entry.final) };
}

export function aiErrorMessage(code: string): string {
  switch (code) {
    case "disabled": case "not_configured": case "missing_api_key": case "provider_disabled": case "missing_credentials":
      return "OpenRouter AI is unavailable because the service is not configured or enabled.";
    case "provider_authentication": case "authentication_failed": case "provider_authentication_failed": case "unauthorized": case "invalid_api_key":
      return "OpenRouter could not authenticate the AI connection.";
    case "unsupported_model": case "model_unavailable": case "invalid_model":
      return "The selected AI model is unavailable or unsupported through OpenRouter.";
    case "provider_quota": case "rate_limited": case "quota_exhausted": case "usage_limit": case "spending_limit": case "daily_limit": case "capacity_exceeded":
      return "The AI session reached an availability, usage or spending limit. Try again later.";
    case "timeout": case "provider_timeout": case "connection_timeout": case "response_timeout":
      return "The AI provider did not respond within the allowed time.";
    case "provider_unavailable":
      return "OpenRouter AI is temporarily unavailable. Check the service configuration or try again later.";
    case "provider_disconnected":
      return "OpenRouter AI disconnected. Pause and resume the session to establish a new AI connection.";
    case "provider_protocol":
      return "OpenRouter returned an unsupported AI response. Pause and resume the session to try again.";
    case "unsupported_media": case "invalid_audio": case "invalid_image":
      return "The AI provider could not process the selected media format.";
    case "session_expired": case "expired":
      return "The AI session expired. Start a new session to continue.";
    case "safety_blocked": case "unsafe_response": case "response_withheld": case "safety_withheld":
      return "An AI response was withheld by the safety policy. Ask an observation or symptom-collection question. For hazardous repair, seek qualified help.";
    default:
      return "The OpenRouter AI connection could not continue. Check the connection status or end the session.";
  }
}
