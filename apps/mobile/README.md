# Mobile application

The Expo Router application includes a public home and about screen, hosted account sign-in, and an authenticated workspace with Live Repair, My Devices, Repair History, Profile, and Settings. The client follows the system theme by default and supports an appearance override for the current session.

Authentication uses the public `fixora-mobile` Keycloak client with Expo AuthSession, PKCE, and Expo SecureStore for refresh credentials. The native development client registers the `fixora-ai://auth/callback` and `fixora-ai://auth/logout` redirects.

Follow the [Android and iOS development build instructions](../../docs/AUTHENTICATION.md#android-and-ios-development-builds) to start the authentication services with a canonical LAN issuer. Copy the [environment template](.env.example) to `.env.local` and set both `EXPO_PUBLIC_API_BASE_URL` and `EXPO_PUBLIC_OIDC_ISSUER` to the addresses reachable by the device. The issuer must match the backend and Keycloak configuration exactly.

Run `npm ci` at the repository root. From `apps/mobile`, build and install a development client with either `npx expo run:ios --device` or `npx expo run:android --device`, then run `npx expo start --dev-client --lan` to serve the JavaScript bundle. Use the installed development client to test the registered URL scheme, secure session restoration, profile updates, and browser logout. Open **Profile → Settings** for the live backend connection check.

From the repository root, run `npm run test --workspace @fixora/mobile`, `npm run typecheck --workspace @fixora/mobile`, `npm run doctor --workspace @fixora/mobile`, and `npm run bundle:check --workspace @fixora/mobile` for automated checks. Physical Android and iOS authentication verification is pending.
