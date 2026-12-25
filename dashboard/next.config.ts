import type { NextConfig } from "next";

// React and Turbopack evaluate code while developing, but not in a build.
const developing = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";

/** The page can only talk to its own server, so a video can't end up anywhere else. */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${developing}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "worker-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  devIndicators: { position: "bottom-right" }, // the other corner holds the face check
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: contentSecurityPolicy },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Content-Type-Options", value: "nosniff" },
      ],
    },
  ],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
    // mediainfo.js looks for this file next to its bundle, but ships it one folder higher.
    resolveAlias: { "MediaInfoModule.wasm": "mediainfo.js/MediaInfoModule.wasm" },
  },
};

export default nextConfig;
