import { createFileRoute } from "@tanstack/react-router";

import { webhookResponse } from "@/server/triggers/webhookResponse";
import type { AppStartContext } from "@/start";

function handle({
  request,
  params,
  context,
}: {
  request: Request;
  params: { token: string };
  context: AppStartContext;
}) {
  return webhookResponse({
    request,
    cradle: context.container.cradle,
    token: params.token,
  });
}

export const Route = createFileRoute("/api/webhooks/$token")({
  server: {
    handlers: {
      GET: handle,
      HEAD: handle,
      POST: handle,
      PUT: handle,
      PATCH: handle,
      DELETE: handle,
    },
  },
});
