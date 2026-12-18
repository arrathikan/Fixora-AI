export const categories = ["monitor", "printer", "computer", "phone", "tablet", "appliance", "other"] as const;
export const recordKinds = ["maintenance", "repair", "observation"] as const;
const modelMatches = ["unreviewed", "ambiguous", "matched", "withdrawn"] as const;

export type DeviceCategory = typeof categories[number];
export type RecordKind = typeof recordKinds[number];
export type ModelMatch = typeof modelMatches[number];

export const categoryLabels: Record<DeviceCategory, string> = {
  monitor: "Monitor", printer: "Printer", computer: "Computer", phone: "Phone",
  tablet: "Tablet", appliance: "Appliance", other: "Other",
};
export const recordLabels: Record<RecordKind, string> = {
  maintenance: "Maintenance", repair: "Repair", observation: "Observation",
};
export const matchLabels: Record<ModelMatch, string> = {
  unreviewed: "Model unreviewed", ambiguous: "Model match ambiguous", matched: "Model matched", withdrawn: "Model withdrawn",
};

export type DeviceFields = {
  category: DeviceCategory;
  manufacturer: string;
  model: string;
  variant: string | null;
  nickname: string | null;
  purchase_date: string | null;
};
export type DeviceCreate = DeviceFields & { client_request_id: string };
export type DeviceInfo = DeviceFields & {
  id: string;
  model_match: ModelMatch;
  guidance_eligible: false;
  created_at: string;
  updated_at: string;
};
export type RecordFields = {
  kind: RecordKind;
  title: string;
  notes: string | null;
  occurred_on: string;
};
export type RecordCreate = RecordFields & { client_request_id: string };
export type PassportRecord = RecordFields & { id: string; source: "owner_reported"; created_at: string };
export type DevicePage = { items: DeviceInfo[]; total: number; limit: number; offset: number };
export type Passport = { device: DeviceInfo; records: PassportRecord[]; total: number; limit: number; offset: number };
export type DeviceFormValues = Omit<DeviceFields, "variant" | "nickname" | "purchase_date"> & {
  variant: string; nickname: string; purchase_date: string;
};
export type RecordFormValues = Omit<RecordFields, "notes"> & { notes: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOneOf<const T extends readonly string[]>(value: unknown, choices: T): value is T[number] {
  return typeof value === "string" && choices.some((choice) => choice === value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function isText(value: unknown, maximum: number, multiline = false): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  const text = multiline ? value.replaceAll("\n", "") : value;
  return Array.from(value).length <= maximum && !/[\u0000-\u001f\u007f-\u009f]/.test(text) &&
    !Array.from(text).some(character => { const point = character.codePointAt(0)!; return point >= 0xd800 && point <= 0xdfff; });
}

function isOptionalText(value: unknown, maximum: number, multiline = false): value is string | null {
  return value === null || isText(value, maximum, multiline);
}

export function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}

function isInteger(value: unknown, minimum: number, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function invalidResponse(): never {
  throw new Error("The device service returned an invalid response. Please try again.");
}

function envelope(value: unknown): Record<string, unknown> {
  if (!isObject(value) || value.error !== null || !isObject(value.data)) return invalidResponse();
  return value.data;
}

function decodeDevice(value: unknown): DeviceInfo {
  if (!isObject(value) || !isUuid(value.id) || !isOneOf(value.category, categories) ||
    !isText(value.manufacturer, 100) || !isText(value.model, 120) || !isOptionalText(value.variant, 120) ||
    !isOptionalText(value.nickname, 120) || (value.purchase_date !== null && !isDate(value.purchase_date)) ||
    !isOneOf(value.model_match, modelMatches) || value.guidance_eligible !== false ||
    !isTimestamp(value.created_at) || !isTimestamp(value.updated_at)) return invalidResponse();
  return {
    id: value.id, category: value.category, manufacturer: value.manufacturer, model: value.model,
    variant: value.variant, nickname: value.nickname, purchase_date: value.purchase_date,
    model_match: value.model_match, guidance_eligible: false,
    created_at: value.created_at, updated_at: value.updated_at,
  };
}

function decodeRecord(value: unknown): PassportRecord {
  if (!isObject(value) || !isUuid(value.id) || !isOneOf(value.kind, recordKinds) ||
    !isText(value.title, 120) || !isOptionalText(value.notes, 1000, true) || !isDate(value.occurred_on) ||
    value.source !== "owner_reported" || !isTimestamp(value.created_at)) return invalidResponse();
  return {
    id: value.id, kind: value.kind, title: value.title, notes: value.notes,
    occurred_on: value.occurred_on, source: "owner_reported", created_at: value.created_at,
  };
}

function pageFields(data: Record<string, unknown>, size: number) {
  if (!isInteger(data.total, 0) || !isInteger(data.limit, 1, 100) || !isInteger(data.offset, 0) ||
    size > data.limit || size > data.total || (size > 0 && data.offset + size > data.total)) return invalidResponse();
  return { total: data.total, limit: data.limit, offset: data.offset };
}

export function parseDevice(value: unknown): DeviceInfo {
  return decodeDevice(envelope(value));
}

export function parseDevicePage(value: unknown): DevicePage {
  const data = envelope(value);
  if (!Array.isArray(data.items)) return invalidResponse();
  return { items: data.items.map(decodeDevice), ...pageFields(data, data.items.length) };
}

export function parsePassport(value: unknown): Passport {
  const data = envelope(value);
  if (!Array.isArray(data.records)) return invalidResponse();
  return { device: decodeDevice(data.device), records: data.records.map(decodeRecord), ...pageFields(data, data.records.length) };
}

export function parseRecord(value: unknown): PassportRecord {
  return decodeRecord(envelope(value));
}

function requiredText(value: string, label: string, maximum: number) {
  if (/[\u0000-\u001f\u007f]/.test(value) || !isText(value.trim(), maximum)) {
    throw new Error(`Enter ${label.toLowerCase()} of 1–${maximum} characters without control characters.`);
  }
  return value.trim();
}

function optionalText(value: string, label: string, maximum: number) {
  return value.trim() ? requiredText(value, label, maximum) : null;
}

function validateDate(value: string, label: string) {
  if (!isDate(value) || value > todayUtc()) throw new Error(`${label} must be a valid date in YYYY-MM-DD format, today or earlier.`);
  return value;
}

export function validateDevice(form: DeviceFormValues): DeviceFields {
  if (!isOneOf(form.category, categories)) throw new Error("Choose a device category.");
  const purchase = form.purchase_date.trim();
  return {
    category: form.category,
    manufacturer: requiredText(form.manufacturer, "Manufacturer", 100),
    model: requiredText(form.model, "Model", 120),
    variant: optionalText(form.variant, "Variant", 120),
    nickname: optionalText(form.nickname, "Nickname", 120),
    purchase_date: purchase ? validateDate(purchase, "Purchase date") : null,
  };
}

function validateNotes(value: string) {
  const cleaned = value.replaceAll("\r\n", "\n").replaceAll("\r", "\n").trim();
  if (!isText(cleaned, 1000, true)) throw new Error("Enter notes of up to 1,000 characters.");
  return cleaned;
}

export function validateRecord(form: RecordFormValues): RecordFields {
  if (!isOneOf(form.kind, recordKinds)) throw new Error("Choose a record type.");
  return {
    kind: form.kind,
    title: requiredText(form.title, "Title", 120),
    notes: form.notes.trim() ? validateNotes(form.notes) : null,
    occurred_on: validateDate(form.occurred_on.trim(), "Date"),
  };
}

export type RequestIdentity = { fingerprint: string; id: string };

export function requestIdentity<T extends DeviceFields | RecordFields>(payload: T, previous: RequestIdentity | null, generate: () => string): RequestIdentity {
  const fingerprint = JSON.stringify(payload);
  return previous?.fingerprint === fingerprint ? previous : { fingerprint, id: generate() };
}

export function deviceTitle(device: DeviceInfo) {
  return device.nickname ?? `${device.manufacturer} ${device.model}`;
}
