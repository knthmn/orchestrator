import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { FileIcon, LoaderCircleIcon, XIcon } from "lucide-react";
import { useId } from "react";

import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import {
  attachmentUrl,
  isInlineImage,
  type MessageAttachment,
} from "@/definitions/attachment.defn";
import type { ComposerAttachment } from "@/hooks/useAttachmentUploads";

export function useFileSize(): (bytes: number) => string {
  const { i18n } = useLingui();
  return (bytes) => {
    const [value, unit] =
      bytes < 1024
        ? [bytes, "byte"]
        : bytes < 1024 * 1024
          ? [bytes / 1024, "kilobyte"]
          : [bytes / (1024 * 1024), "megabyte"];
    return new Intl.NumberFormat(i18n.locale, {
      style: "unit",
      unit,
      unitDisplay: "short",
      maximumFractionDigits: unit === "byte" ? 0 : 1,
    }).format(value);
  };
}

/** The files of a sent message: images as thumbnails, other files as links. */
export function MessageAttachments({
  attachments,
  className,
}: {
  attachments: readonly MessageAttachment[] | undefined;
  className?: string;
}) {
  const { t } = useLingui();
  const fileSize = useFileSize();
  const baseId = useId();
  const unsharedId = (item: MessageAttachment) =>
    item.notShared === true ? `${baseId}-${item.id}` : undefined;
  if (attachments === undefined || attachments.length === 0) return null;
  const images = attachments.filter((item) => isInlineImage(item.mimeType));
  const files = attachments.filter((item) => !isInlineImage(item.mimeType));
  return (
    <div
      className={cn("flex flex-col gap-2", className)}
      role="group"
      aria-label={t`Attached files`}
    >
      {images.length === 0 ? null : (
        <ul className="flex flex-wrap gap-2">
          {images.map((image) => (
            <li key={image.id} className="flex flex-col items-start gap-1">
              <a
                href={attachmentUrl(image.id)}
                target="_blank"
                rel="noreferrer noopener"
                title={image.name}
                aria-describedby={unsharedId(image)}
              >
                <img
                  src={attachmentUrl(image.id)}
                  alt={image.name}
                  loading="lazy"
                  className="max-h-40 max-w-60 rounded-md border object-contain"
                />
              </a>
              {image.notShared === true ? (
                <NotShared id={unsharedId(image)} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {files.length === 0 ? null : (
        <ul className="flex flex-wrap gap-2">
          {files.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center gap-1">
              <a
                href={attachmentUrl(file.id)}
                download={file.name}
                aria-describedby={unsharedId(file)}
                className="inline-flex max-w-72 items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-sm text-foreground hover:bg-muted"
              >
                <FileIcon aria-hidden className="size-4 shrink-0" />
                <span className="truncate">{file.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {fileSize(file.size)}
                </span>
              </a>
              {file.notShared === true ? (
                <NotShared id={unsharedId(file)} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NotShared({ id }: { id: string | undefined }) {
  return (
    <span id={id}>
      <StateIndicator state="quiet">
        <Trans>Not shared</Trans>
      </StateIndicator>
    </span>
  );
}

/** The files in the composer, with their upload state. */
export function ComposerAttachments({
  items,
  onRemove,
  onRetry,
}: {
  items: readonly ComposerAttachment[];
  onRemove: (key: string) => void;
  onRetry: (key: string) => void;
}) {
  const { t } = useLingui();
  const fileSize = useFileSize();
  if (items.length === 0) return null;
  return (
    <ul aria-label={t`Files to send`} className="flex flex-wrap gap-2">
      {items.map((item) => {
        const name = item.name;
        return (
          <li
            key={item.key}
            className={cn(
              "inline-flex max-w-72 items-center gap-1.5 rounded-md border px-2 py-1 text-sm",
              item.status === "failed" && "border-destructive text-destructive",
            )}
          >
            {item.status === "uploading" ? (
              <LoaderCircleIcon
                aria-hidden
                className="size-4 shrink-0 animate-spin"
              />
            ) : (
              <FileIcon aria-hidden className="size-4 shrink-0" />
            )}
            <span className="truncate">{name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {item.status === "uploading" ? (
                <Trans>Uploading</Trans>
              ) : item.status === "failed" ? (
                <Trans>Upload failed</Trans>
              ) : (
                fileSize(item.size)
              )}
            </span>
            {item.status === "failed" ? (
              <Button
                type="button"
                variant="link"
                size="xs"
                onClick={() => {
                  onRetry(item.key);
                }}
              >
                <Trans>Try again</Trans>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t`Remove ${name}`}
              onClick={() => {
                onRemove(item.key);
              }}
            >
              <XIcon />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
