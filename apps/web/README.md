# Web application

The Next.js App Router preview provides the Home, Dashboard, Live Repair, AI Diagnosis, Visual Guide, My Devices, Repair History, Technician Support, Settings, Profile, and About pages. Keycloak provides hosted sign-in, registration, email verification and password recovery. The workspace and administrator access check require an authenticated session.

Follow the [authentication development setup](../../docs/AUTHENTICATION.md#local-setup-on-macos) to configure Keycloak, the backend and `.env.local`. Run `npm ci` and `npm run dev --workspace @fixora/web` from the repository root. Authentication uses an opaque HttpOnly session cookie, with tokens held on the Next.js server. The top bar displays application availability. **Settings** lets you retry the live check and choose the system, light or dark theme.

[Local setup and checks](../../README.md#local-development-on-macos)
