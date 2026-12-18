import { randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_MAX_AGE = 8 * 60 * 60;
export const SESSION_IDLE_AGE = 30 * 60;
export const TRANSACTION_MAX_AGE = 10 * 60;
const REFRESH_MARGIN_MS = 15_000;

export type SessionTokens = {
  accessToken: string;
  refreshToken: string | null;
  accessExpiresAt: number;
  issuer: string;
  subject: string;
};

export type AuthTransaction = {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
};

type SessionEntry = {
  tokens: SessionTokens;
  expiresAt: number;
  lastSeen: number;
  csrfToken: string;
  refreshing?: Promise<SessionTokens | null>;
};

type TransactionEntry = AuthTransaction & { expiresAt: number };

export class SessionStore {
  private sessions = new Map<string, SessionEntry>();
  private transactions = new Map<string, TransactionEntry>();
  private readonly clock: () => number;

  constructor(clock: () => number = Date.now) {
    this.clock = clock;
  }

  private randomId(): string {
    return randomBytes(32).toString("base64url");
  }

  private current(id: string): SessionEntry | undefined {
    const entry = this.sessions.get(id);
    const now = this.clock();
    if (entry && (entry.expiresAt <= now || entry.lastSeen + SESSION_IDLE_AGE * 1000 <= now)) {
      this.sessions.delete(id);
      return undefined;
    }
    return entry;
  }

  create(tokens: SessionTokens): string {
    for (const id of this.sessions.keys()) this.current(id);
    if (this.sessions.size >= 2_000) throw new Error("Session capacity reached");
    const id = this.randomId();
    const now = this.clock();
    this.sessions.set(id, { tokens, lastSeen: now, expiresAt: now + SESSION_MAX_AGE * 1000, csrfToken: this.randomId() });
    return id;
  }

  destroy(id: string): SessionTokens | null {
    const current = this.current(id);
    this.sessions.delete(id);
    return current?.tokens ?? null;
  }

  peek(id: string): SessionTokens | null {
    return this.current(id)?.tokens ?? null;
  }

  csrf(id: string): string | null {
    return this.current(id)?.csrfToken ?? null;
  }

  validCsrf(id: string, token: unknown): boolean {
    const expected = this.csrf(id);
    if (!expected || typeof token !== "string") return false;
    const provided = Buffer.from(token);
    const actual = Buffer.from(expected);
    return provided.length === actual.length && timingSafeEqual(provided, actual);
  }

  begin(transaction: AuthTransaction): string {
    for (const [id, record] of this.transactions) {
      if (record.expiresAt <= this.clock()) this.transactions.delete(id);
    }
    if (this.transactions.size >= 1_000) throw new Error("Authentication capacity reached");
    const id = this.randomId();
    this.transactions.set(id, { ...transaction, expiresAt: this.clock() + TRANSACTION_MAX_AGE * 1000 });
    return id;
  }

  consume(id: string): AuthTransaction | null {
    const record = this.transactions.get(id);
    this.transactions.delete(id);
    return record && record.expiresAt > this.clock() ? record : null;
  }

  async resolve(
    id: string,
    refresh: (tokens: SessionTokens) => Promise<SessionTokens>,
    rejectedAccessToken?: string,
  ): Promise<SessionTokens | null> {
    const entry = this.current(id);
    if (!entry) {
      console.warn("Web authentication rejected: missing or expired session");
      return null;
    }
    entry.lastSeen = this.clock();

    if (entry.refreshing) {
      const refreshed = await entry.refreshing;
      return this.current(id) === entry ? refreshed : null;
    }

    const rejected = rejectedAccessToken === entry.tokens.accessToken;
    const needsRefresh = entry.tokens.accessExpiresAt - this.clock() <= REFRESH_MARGIN_MS;
    if (!rejected && (!needsRefresh || (!entry.tokens.refreshToken && entry.tokens.accessExpiresAt > this.clock()))) {
      return entry.tokens;
    }
    if (!entry.tokens.refreshToken) {
      console.warn("Web authentication failed: refresh token unavailable");
      this.destroy(id);
      return null;
    }

    entry.refreshing = (async () => {
      try {
        const next = await refresh(entry.tokens);
        if (
          this.current(id) !== entry || next.issuer !== entry.tokens.issuer ||
          next.subject !== entry.tokens.subject || next.accessExpiresAt <= this.clock()
        ) {
          console.warn("Web authentication failed: unusable refreshed session");
          this.destroy(id);
          return null;
        }
        entry.tokens = next;
        return next;
      } catch {
        console.warn("Web authentication failed: session refresh");
        this.destroy(id);
        return null;
      } finally {
        delete entry.refreshing;
      }
    })();
    return entry.refreshing;
  }
}
