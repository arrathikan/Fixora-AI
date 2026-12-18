import { parseStoredCredential, type StoredCredential } from "./auth-contracts.ts";

export const credentialKey = "fixora.oidc.refresh.v1";

export type CredentialStore = {
  load(): Promise<StoredCredential | null>;
  save(credential: StoredCredential): Promise<void>;
  clear(): Promise<void>;
};

type SecureStorage = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

export function createCredentialStore(storage: SecureStorage): CredentialStore {
  return {
    async load() {
      const raw = await storage.getItemAsync(credentialKey);
      const credential = parseStoredCredential(raw);
      if (raw !== null && credential === null) await storage.deleteItemAsync(credentialKey);
      return credential;
    },
    save(credential) {
      // The refresh credential is the only token persisted. Access and ID tokens
      // stay in memory; the identity metadata ties restoration to its issuer.
      return storage.setItemAsync(credentialKey, JSON.stringify({
        issuer: credential.issuer,
        subject: credential.subject,
        nonce: credential.nonce,
        refreshToken: credential.refreshToken,
      }));
    },
    async clear() {
      try {
        await storage.deleteItemAsync(credentialKey);
      } catch {
        // If deletion is temporarily unavailable, overwrite with a signed-out marker.
        await storage.setItemAsync(credentialKey, "null");
      }
    },
  };
}
