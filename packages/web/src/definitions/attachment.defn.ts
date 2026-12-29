import * as z from "zod";

import { AgentId } from "@/definitions/agent.defn";

export const ATTACHMENT_MAX_MIB = 25;
export const ATTACHMENT_MAX_BYTES = ATTACHMENT_MAX_MIB * 1024 * 1024;
export const ATTACHMENTS_PER_MESSAGE = 10;
export const ATTACHMENTS_GUEST_PATH = "/attachments";
export const AGENT_NEW_FILES_MAX_MIB = 500;
export const AGENT_NEW_FILES_MAX_BYTES = AGENT_NEW_FILES_MAX_MIB * 1024 * 1024;
export const AGENT_NEW_FILES_WINDOW_MS = 24 * 60 * 60 * 1000;
export const UNSENT_ATTACHMENT_TTL_MS = 24 * 60 * 60 * 1000;

/** Image types the chat shows inline. Other files download. */
export const INLINE_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;

export const AttachmentId = z.uuid();
export type AttachmentId = z.infer<typeof AttachmentId>;

export const AttachmentDto = z.object({
  id: AttachmentId,
  name: z.string(),
  mimeType: z.string(),
  size: z.number().int().nonnegative(),
});
export type AttachmentDto = z.infer<typeof AttachmentDto>;

export const AttachmentOrigin = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user"), userId: z.string(), name: z.string() }),
  z.object({ type: z.literal("agent"), agentId: AgentId, name: z.string() }),
]);
export type AttachmentOrigin = z.infer<typeof AttachmentOrigin>;

export const MessageAttachment = AttachmentDto.extend({
  origin: AttachmentOrigin.exactOptional(),
  notShared: z.literal(true).exactOptional(),
});
export type MessageAttachment = z.infer<typeof MessageAttachment>;

export const AttachmentUploadInput = z.object({
  file: z.file().max(ATTACHMENT_MAX_BYTES),
});
export type AttachmentUploadInput = z.infer<typeof AttachmentUploadInput>;

export function attachmentUrl(id: string): string {
  return `/api/attachments/${id}`;
}

export function attachmentGuestPath(attachment: {
  id: string;
  name: string;
}): string {
  return `${ATTACHMENTS_GUEST_PATH}/${attachment.id}/${attachment.name}`;
}

export function isInlineImage(mimeType: string): boolean {
  return (INLINE_IMAGE_TYPES as readonly string[]).includes(mimeType);
}
