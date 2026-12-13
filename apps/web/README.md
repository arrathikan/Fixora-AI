# Web application

The Next.js App Router preview provides the Home, Dashboard, Live Repair, AI Diagnosis, Visual Guide, My Devices, Repair History, Technician Support, Settings, and About pages.

Copy the [environment template](.env.example) to `.env.local` and set `NEXT_PUBLIC_API_BASE_URL`. Run `npm ci` and `npm run dev --workspace @fixora/web` from the repository root. The top bar displays application availability. **Settings** lets you retry the live check and choose the system, light or dark theme. The browser stores only the explicit appearance preference.

[Local setup and checks](../../README.md#local-development-on-macos)
