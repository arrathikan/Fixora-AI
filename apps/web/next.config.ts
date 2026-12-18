import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@fixora/shared"],
  devIndicators: false,
  logging: {
    incomingRequests: { ignore: [/\/api\/auth\/callback/] },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          // Same-origin HTML forms must send their Origin for CSRF validation.
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
      {
        source: "/api/auth/callback",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default nextConfig;
