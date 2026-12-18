import { isRole, type Role } from "./policy.ts";

export const languages = ["en", "ta", "si"] as const;
export type Language = (typeof languages)[number];

export type Profile = {
  id: string;
  identity_issuer: string;
  identity_subject: string;
  email: string;
  display_name: string;
  preferred_language: Language;
  account_status: "active" | "disabled";
  created_at: string;
  updated_at: string;
  roles: Role[];
};

export type ProfileUpdate = Pick<Profile, "display_name" | "preferred_language">;

export function isLanguage(value: unknown): value is Language {
  return languages.some((language) => language === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function envelopeProfile(value: unknown): Profile | null {
  if (!isRecord(value) || value.error !== null || !isRecord(value.data)) return null;
  const profile = value.data;
  const stringFields = [
    "id", "identity_issuer", "identity_subject", "email", "display_name", "created_at", "updated_at",
  ] as const;
  if (stringFields.some((field) => typeof profile[field] !== "string")) return null;
  if (!isLanguage(profile.preferred_language)) return null;
  if (profile.account_status !== "active" && profile.account_status !== "disabled") return null;
  if (!Array.isArray(profile.roles)) return null;

  return {
    id: profile.id as string,
    identity_issuer: profile.identity_issuer as string,
    identity_subject: profile.identity_subject as string,
    email: profile.email as string,
    display_name: profile.display_name as string,
    preferred_language: profile.preferred_language,
    account_status: profile.account_status,
    created_at: profile.created_at as string,
    updated_at: profile.updated_at as string,
    roles: profile.roles.filter(isRole),
  };
}

export function parseProfileForm(form: FormData): ProfileUpdate | null {
  const fields = [...form.keys()];
  if (fields.length !== 3 || new Set(fields).size !== 3 ||
    fields.some((key) => !["csrf", "display_name", "preferred_language"].includes(key))) return null;
  const name = form.get("display_name");
  const language = form.get("preferred_language");
  if (typeof name !== "string" || !isLanguage(language)) return null;
  const displayName = name.trim();
  if (!displayName || displayName.length > 120 || [...name].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
    return null;
  }
  return { display_name: displayName, preferred_language: language };
}
