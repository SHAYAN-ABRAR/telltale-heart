import { serviceUrl } from "./service";

/** Passes the video on to the Python service and its progress back, without storing either. */
export async function POST(request: Request) {
  // Other websites could otherwise keep the service busy through a visitor's browser.
  const origin = request.headers.get("origin");
  if (origin && URL.parse(origin)?.host !== request.headers.get("host"))
    return Response.json({ detail: "Requests from other websites are not allowed." }, { status: 403 });
  if (!request.body) return Response.json({ detail: "The request holds no video." }, { status: 400 });
  try {
    const answer = await fetch(serviceUrl("/api/analyse"), {
      method: "POST",
      body: request.body,
      signal: request.signal,
      duplex: "half",
    } as RequestInit);
    return new Response(answer.body, {
      status: answer.status,
      headers: {
        "content-type": answer.headers.get("content-type") ?? "application/json",
        "cache-control": "no-store, no-transform", // compression would hold the progress back
      },
    });
  } catch {
    return Response.json({ detail: "The face-pulse service can’t be reached." }, { status: 502 });
  }
}
