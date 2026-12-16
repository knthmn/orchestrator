import { createFileRoute } from "@tanstack/react-router";

import { readLimited } from "@/server/services/WebhookService";
import { sharedEnv } from "@/shared-env";
import type { AppStartContext } from "@/start";

const BODY_MAX = 64 * 1024;

async function handle({
  request,
  params,
  context,
}: {
  request: Request;
  params: { token: string };
  context: AppStartContext;
}) {
  const reply = (status: number) =>
    new Response(null, {
      status,
      headers: { "cache-control": "no-store" },
    });
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > BODY_MAX) return reply(413);
  const bytes = await readLimited(request.body, BODY_MAX);
  if (bytes === undefined) return reply(413);
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    body = undefined;
  }
  const { gmailInbound, logger } = context.container.cradle;
  const result = await gmailInbound.receive({
    token: params.token,
    origin: sharedEnv.ORIGIN,
    authorization: request.headers.get("authorization"),
    body,
  });
  void result.sync?.catch((error: unknown) => {
    logger.error({ err: error }, "Gmail sync failed");
  });
  return reply(result.status);
}

export const Route = createFileRoute("/api/google/push/$token")({
  server: { handlers: { POST: handle } },
});
