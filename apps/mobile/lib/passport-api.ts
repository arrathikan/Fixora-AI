import { AuthError } from "./auth-contracts.ts";
import {
  isUuid, parseDevice, parseDevicePage, parsePassport, parseRecord,
  type DeviceCreate, type DeviceFields, type RecordCreate,
} from "./passport-contracts.ts";

export type PassportRequest = { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: DeviceCreate | DeviceFields | RecordCreate };
type Request = (path: string, options?: PassportRequest) => Promise<unknown>;

const pageLimit = 20;

function resource(id: string) {
  if (!isUuid(id)) throw new AuthError("Invalid device identifier.");
  return "/api/v1/devices/" + id;
}

function pageQuery(offset: number) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new AuthError("Invalid page.");
  return `?limit=${pageLimit}&offset=${offset}`;
}

async function confirmDeletion(response: Promise<unknown>) {
  if (await response !== undefined) throw new AuthError("The device service did not confirm deletion.");
}

export function createPassportApi(request: Request) {
  return {
    async listDevices(offset = 0) {
      const page = parseDevicePage(await request("/api/v1/devices" + pageQuery(offset)));
      if (page.offset !== offset) throw new AuthError("The device service returned the wrong page.");
      return page;
    },
    async createDevice(device: DeviceCreate) {
      return parseDevice(await request("/api/v1/devices", { method: "POST", body: device }));
    },
    async updateDevice(id: string, device: DeviceFields) {
      const result = parseDevice(await request(resource(id), { method: "PATCH", body: device }));
      if (result.id !== id) throw new AuthError("The device service returned the wrong device.");
      return result;
    },
    deleteDevice(id: string) { return confirmDeletion(request(resource(id), { method: "DELETE" })); },
    async getPassport(id: string, offset = 0) {
      const result = parsePassport(await request(resource(id) + "/passport" + pageQuery(offset)));
      if (result.device.id !== id || result.offset !== offset) throw new AuthError("The device service returned the wrong passport.");
      return result;
    },
    async createRecord(id: string, record: RecordCreate) {
      return parseRecord(await request(resource(id) + "/passport/records", { method: "POST", body: record }));
    },
    deleteRecord(id: string, recordId: string) {
      if (!isUuid(recordId)) throw new AuthError("Invalid history record identifier.");
      return confirmDeletion(request(resource(id) + "/passport/records/" + recordId, { method: "DELETE" }));
    },
  };
}

export type PassportApi = ReturnType<typeof createPassportApi>;
