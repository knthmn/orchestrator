import { createFileRoute } from "@tanstack/react-router";

import type { AppStartContext } from "@/start";

async function handle({
  request,
  context,
}: {
  request: Request;
  context: AppStartContext;
}) {
  return await context.container.cradle.auth.handler(request);
}

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
      PUT: handle,
      PATCH: handle,
      DELETE: handle,
    },
  },
});
