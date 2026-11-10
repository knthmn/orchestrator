import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

import { AttachmentId, isInlineImage } from "@/definitions/attachment.defn";
import type { Cradle } from "@/server/cradle";

const notFound = () =>
  new Response("Not found", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });

/** Serve an attachment to a signed-in user who may read it. */
export async function attachmentResponse({
  request,
  cradle,
  id,
}: {
  request: Request;
  cradle: Pick<Cradle, "auth" | "attachments">;
  id: string;
}): Promise<Response> {
  if (!AttachmentId.safeParse(id).success) return notFound();
  const session = await cradle.auth.api.getSession({
    headers: request.headers,
  });
  if (session === null) return notFound();
  const found = await cradle.attachments.readable(session.user.id, id);
  if (found === undefined) return notFound();
  const info = await stat(found.path).catch(() => undefined);
  if (info === undefined || !info.isFile()) return notFound();
  const inline = isInlineImage(found.row.mimeType);
  const headers = new Headers({
    "Content-Type": inline ? found.row.mimeType : "application/octet-stream",
    "Content-Length": String(info.size),
    "Content-Disposition": contentDisposition(
      inline ? "inline" : "attachment",
      found.row.name,
    ),
    "Cache-Control": "private, max-age=31536000, immutable",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  });
  if (request.method === "HEAD") return new Response(null, { headers });
  const body = Readable.toWeb(createReadStream(found.path)) as ReadableStream;
  return new Response(body, { headers });
}

export function contentDisposition(
  type: "inline" | "attachment",
  name: string,
): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
