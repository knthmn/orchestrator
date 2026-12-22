import type { Cradle } from "@/server/cradle";

export const FORCED_HEADERS = {
  "content-security-policy": "sandbox; default-src 'none'",
  "x-content-type-options": "nosniff",
};

export async function webhookResponse({
  request,
  cradle,
  token,
}: {
  request: Request;
  cradle: Pick<Cradle, "webhooks">;
  token: string;
}): Promise<Response> {
  const result = await cradle.webhooks.receive({
    token,
    method: request.method,
    query: new URL(request.url).search,
    headers: [...request.headers],
    contentLength: contentLength(request.headers),
    body: request.body,
  });
  if (result.isOk()) {
    const response = result.value;
    if (response === null) return plain(200, "ok");
    const headers = new Headers(response.headers);
    if (!headers.has("content-type")) {
      headers.set("content-type", "text/plain; charset=utf-8");
    }
    if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
    for (const [name, value] of Object.entries(FORCED_HEADERS)) {
      headers.set(name, value);
    }
    return new Response(request.method === "HEAD" ? null : response.body, {
      status: response.status,
      headers,
    });
  }
  switch (result.error.type) {
    case "WEBHOOK_NOT_FOUND":
      return plain(404, "Not found");
    case "WEBHOOK_PAUSED":
      return plain(503, "Paused");
    case "SIGNING_KEY_MISSING":
      return plain(503, "Unavailable");
    case "BODY_TOO_LARGE":
      return plain(413, "Payload too large");
    case "RATE_LIMITED":
      return plain(429, "Too many requests", {
        "retry-after": String(result.error.data.retryAfterSeconds),
      });
  }
}

function contentLength(headers: Headers): number | undefined {
  const value = headers.get("content-length");
  if (value === null || !/^\d+$/.test(value)) return undefined;
  return Number(value);
}

function plain(
  status: number,
  text: string,
  headers: Record<string, string> = {},
): Response {
  return new Response(text, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
      ...FORCED_HEADERS,
    },
  });
}
