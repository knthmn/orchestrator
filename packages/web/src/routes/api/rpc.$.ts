import { RPCHandler } from "@orpc/server/fetch";
import { createFileRoute } from "@tanstack/react-router";
import { getRequestHeaders } from "@tanstack/react-start/server";

import { appRouter } from "@/server/endpoints/router";
import type { AppStartContext } from "@/start";

const handler = new RPCHandler(appRouter);

async function handle({
  request,
  context,
}: {
  request: Request;
  context: AppStartContext;
}) {
  const { response } = await handler.handle(request, {
    prefix: "/api/rpc",
    context: {
      headers: getRequestHeaders(),
      cradle: context.container.cradle,
    },
  });

  return response ?? new Response("Not found", { status: 404 });
}

export const Route = createFileRoute("/api/rpc/$")({
  server: {
    handlers: {
      HEAD: handle,
      GET: handle,
      POST: handle,
      PUT: handle,
      PATCH: handle,
      DELETE: handle,
    },
  },
});
