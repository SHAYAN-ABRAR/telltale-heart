/** Address of the Python service. Read on every request, so that it can change without a build. */
export const serviceUrl = (path: string) =>
  new URL(path, process.env.FORENSICS_API_URL ?? "http://127.0.0.1:8000");
