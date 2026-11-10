import { createFileRoute } from "@tanstack/react-router";

import { attachmentResponse } from "@/server/attachments/attachmentResponse";
import type { AppStartContext } from "@/start";

function handle({
  request,
  params,
  context,
}: {
  request: Request;
  params: { id: string };
  context: AppStartContext;
}) {
  return attachmentResponse({
    request,
    cradle: context.container.cradle,
    id: params.id,
  });
}

export const Route = createFileRoute("/api/attachments/$id")({
  server: {
    handlers: {
      GET: handle,
      HEAD: handle,
    },
  },
});
