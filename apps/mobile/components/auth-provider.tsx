import * as SecureStore from "expo-secure-store";
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState } from "react-native";
import { AuthError, readConfiguration, type AuthIntent, type ProfilePatch } from "../lib/auth-contracts";
import { createCredentialStore } from "../lib/auth-storage";
import { createAuthTransport } from "../lib/native-oidc";
import { MobileSession, canAccessWorkspace } from "../lib/session";
import { createPassportApi, type PassportApi } from "../lib/passport-api";
import { createLiveApi, type LiveApi } from "../lib/live-api";

type AuthContextValue = {
  state: ReturnType<MobileSession["getSnapshot"]>;
  configured: boolean;
  canAccessWorkspace: boolean;
  signIn(intent: AuthIntent): Promise<void>;
  signOut(): Promise<void>;
  updateProfile(patch: ProfilePatch): ReturnType<MobileSession["updateProfile"]>;
  passport: PassportApi;
  live: LiveApi;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function createNativeSession() {
  const config = readConfiguration(
    process.env.EXPO_PUBLIC_OIDC_ISSUER,
    process.env.EXPO_PUBLIC_API_BASE_URL,
    __DEV__,
  );
  const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  const storage = createCredentialStore({
    getItemAsync: (key) => SecureStore.getItemAsync(key, options),
    setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, options),
    deleteItemAsync: (key) => SecureStore.deleteItemAsync(key, options),
  });
  return new MobileSession(config.issuer, storage, createAuthTransport(config));
}

function SessionProvider({ session, children }: { session: MobileSession; children: ReactNode }) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const passport = useMemo(() => createPassportApi((path, options) => session.requestPassport(path, options)), [session]);
  const live = useMemo(() => createLiveApi((path, options) => session.requestLive(path, options)), [session]);

  useEffect(() => {
    void session.restore();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void session.keepFresh();
    });
    return () => subscription.remove();
  }, [session]);

  const expiresAt = state.phase === "authenticated" ? state.expiresAt : null;
  useEffect(() => {
    if (expiresAt === null) return;
    const remaining = expiresAt - Date.now();
    const refreshTimer = setTimeout(() => void session.keepFresh(), Math.max(1000, remaining - 30_000));
    const expirationTimer = setTimeout(() => void session.keepFresh(), Math.max(0, remaining));
    return () => {
      clearTimeout(refreshTimer);
      clearTimeout(expirationTimer);
    };
  }, [session, expiresAt]);

  return (
    <AuthContext.Provider value={{
      state,
      configured: true,
      canAccessWorkspace: canAccessWorkspace(state),
      signIn: (intent) => session.signIn(intent),
      signOut: () => session.signOut(),
      updateProfile: (patch) => session.updateProfile(patch),
      passport,
      live,
    }}>{children}</AuthContext.Provider>
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [{ session, message }] = useState(() => {
    try {
      return { session: createNativeSession(), message: null };
    } catch (error) {
      return {
        session: null,
        message: error instanceof AuthError ? error.message : "Sign-in configuration is unavailable.",
      };
    }
  });

  if (!session) {
    return (
      <AuthContext.Provider value={{
        state: { phase: "signed-out", busy: null, message },
        configured: false,
        canAccessWorkspace: false,
        signIn: async () => {},
        signOut: async () => {},
        updateProfile: async () => { throw new AuthError("Sign-in is unavailable."); },
        passport: createPassportApi(async () => { throw new AuthError("Sign-in is unavailable."); }),
        live: createLiveApi(async () => { throw new AuthError("Sign-in is unavailable."); }),
      }}>{children}</AuthContext.Provider>
    );
  }

  return <SessionProvider session={session}>{children}</SessionProvider>;
}

export function useAuth() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("AuthProvider is required");
  return auth;
}
