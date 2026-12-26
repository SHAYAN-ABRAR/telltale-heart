// React and Turbopack evaluate code while developing, but not in a build.
const developing = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";

/** The page can only talk to its own server, so a video can't end up anywhere else. */
export const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${developing}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "worker-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");
