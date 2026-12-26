import type { NextConfig } from "next";
import { contentSecurityPolicy } from "./lib/csp";

/** Where GitHub Pages serves the online version. `npm run build:online` sets it from `online.env`. */
const pagesPath = process.env.NEXT_PUBLIC_PAGES_PATH;

/** The version people run themselves. Its server passes videos on to the face check. */
const withServer: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: `${contentSecurityPolicy}; frame-ancestors 'none'` },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Content-Type-Options", value: "nosniff" },
      ],
    },
  ],
};

/** The online version: plain files in `out/`, because GitHub Pages runs no server. */
const asFiles: NextConfig = {
  output: "export",
  basePath: pagesPath,
  trailingSlash: true, // otherwise the router looks for the data of the start page outside this path
  pageExtensions: ["tsx"], // leaves out the route handlers, which need a server
  images: { unoptimized: true },
};

const nextConfig: NextConfig = {
  ...(pagesPath === undefined ? withServer : asFiles),
  devIndicators: { position: "bottom-right" }, // the other corner holds the face check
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
