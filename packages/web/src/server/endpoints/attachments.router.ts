import {
  AttachmentDto,
  AttachmentUploadInput,
} from "@/definitions/attachment.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

export const attachmentsRouter = {
  upload: authenticatedProcedure
    .errors({ FILE_TOO_LARGE: { status: 413 } })
    .input(AttachmentUploadInput)
    .output(AttachmentDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.attachments.upload(context.user.id, input.file),
        errors,
      ),
    ),
};
