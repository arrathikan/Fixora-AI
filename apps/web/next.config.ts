import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@fixora/shared"],
  devIndicators: false,
};

export default nextConfig;
