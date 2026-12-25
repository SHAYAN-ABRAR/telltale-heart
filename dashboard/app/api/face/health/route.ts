import { connection } from "next/server";
import { serviceUrl } from "../service";

const PATIENCE_MS = 3000;

export async function GET() {
  await connection();
  try {
    const response = await fetch(serviceUrl("/api/health"), {
      cache: "no-store",
      signal: AbortSignal.timeout(PATIENCE_MS),
    });
    const answer = await response.json();
    if (answer?.status === "ok") return Response.json({ connected: true });
    return Response.json({ connected: false, reason: "Something else answers at its address." });
  } catch (error) {
    const slow = error instanceof Error && error.name === "TimeoutError";
    return Response.json({ connected: false, reason: slow ? "It doesn’t answer." : "Nothing runs at its address." });
  }
}
