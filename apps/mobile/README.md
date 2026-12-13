# Mobile application

The Expo Router preview includes Home, Live Repair, My Devices, Repair History, Profile, Settings, and About. The client follows the system theme by default and supports an appearance override for the current session.

Copy the [environment template](.env.example) to `.env.local` and set `EXPO_PUBLIC_API_BASE_URL` to the backend origin reachable from your device. Run `npm ci` at the repository root, then `npm run start --workspace @fixora/mobile -- --lan`. Open **Profile → Settings** for the live connection check.

[Physical-device setup](../../README.md#test-on-an-iphone-or-android-phone) · [Mobile checks](../../README.md#checks)
