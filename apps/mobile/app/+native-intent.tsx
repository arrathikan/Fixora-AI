import { callbackUri, logoutUri } from "../lib/auth-contracts";

export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  // AuthSession consumes the original browser response. The navigation layer
  // needs only the return-screen path, with no one-time code or state in history.
  const base = path.split(/[?#]/, 1)[0];
  if (base === callbackUri || base === "/auth/callback") return "/auth/callback";
  if (base === logoutUri || base === "/auth/logout") return "/auth/logout";
  return path;
}
