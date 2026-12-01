import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  ...(process.env.NODE_ENV === "development" && process.env.ISDC_ISOLATED_RETURNS_REVIEW === "1"
    ? {
        distDir: ".next/isolated-returns-review",
        typescript: { tsconfigPath: "tsconfig.isolated-returns-review.json" },
      }
    : {}),
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  experimental: {
    serverActions: {
      bodySizeLimit: "6mb",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
