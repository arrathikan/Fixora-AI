import {
  isUuid, parseDevice, parseDevicePage, parsePassport, parseRecord, validateDevice, validateRecord,
  type DeviceCategory, type RecordKind,
} from "@fixora/shared/passport";

export function readOffset(value: unknown): number {
  if (typeof value !== "string" || !/^\d{1,7}$/.test(value)) return 0;
  return Number(value);
}

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export function readDeviceForm(form: FormData) {
  return validateDevice({
    category: field(form, "category") as DeviceCategory,
    manufacturer: field(form, "manufacturer"), model: field(form, "model"),
    variant: field(form, "variant"), nickname: field(form, "nickname"), purchase_date: field(form, "purchase_date"),
  });
}

export function readRecordForm(form: FormData) {
  return validateRecord({ kind: field(form, "kind") as RecordKind, title: field(form, "title"), notes: field(form, "notes"), occurred_on: field(form, "occurred_on") });
}

export function userDevicePath(value: unknown) {
  return isUuid(value) ? `/my-devices/${value}` : "/my-devices";
}

export function decodeDevice(value: unknown) { return parseDevice(value); }
export function decodeDevices(value: unknown) { return parseDevicePage(value); }
export function decodePassport(value: unknown) { return parsePassport(value); }
export function decodeRecord(value: unknown) { return parseRecord(value); }
