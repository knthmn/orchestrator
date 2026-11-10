import { useCallback, useState } from "react";

import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENTS_PER_MESSAGE,
  type AttachmentDto,
} from "@/definitions/attachment.defn";
import { client } from "@/lib/orpc";

/** A file in the composer: uploading, uploaded, or failed. */
export type ComposerAttachment = {
  key: string;
  name: string;
  size: number;
  status: "uploading" | "done" | "failed";
  attachment: AttachmentDto | undefined;
};

export type AttachmentProblem = "too-many" | "too-large";

export type AttachmentUploads = {
  items: ComposerAttachment[];
  /** Why the last files were not all added. */
  problem: AttachmentProblem | undefined;
  uploading: boolean;
  failed: boolean;
  add: (files: readonly File[]) => void;
  /** Put back files that are already uploaded, such as ones a stop withdrew. */
  restore: (attachments: readonly AttachmentDto[]) => void;
  remove: (key: string) => void;
  retry: (key: string) => void;
  clear: () => void;
  uploaded: () => AttachmentDto[];
};

/** The files a user attaches to the next message, uploaded as soon as added. */
export function useAttachmentUploads(): AttachmentUploads {
  const [items, setItems] = useState<ComposerAttachment[]>([]);
  const [files, setFiles] = useState<ReadonlyMap<string, File>>(new Map());
  const [problem, setProblem] = useState<AttachmentProblem>();

  const update = useCallback(
    (key: string, change: Partial<ComposerAttachment>) => {
      setItems((current) =>
        current.map((item) =>
          item.key === key ? { ...item, ...change } : item,
        ),
      );
    },
    [],
  );

  const upload = useCallback(
    (key: string, file: File) => {
      update(key, { status: "uploading" });
      client.attachments.upload({ file }).then(
        (attachment) => {
          update(key, { status: "done", attachment });
        },
        () => {
          update(key, { status: "failed" });
        },
      );
    },
    [update],
  );

  const add = useCallback(
    (added: readonly File[]) => {
      if (added.length === 0) return;
      const room = Math.max(0, ATTACHMENTS_PER_MESSAGE - items.length);
      const fitting = added.filter((file) => file.size <= ATTACHMENT_MAX_BYTES);
      const accepted = fitting.slice(0, room);
      setProblem(
        fitting.length > room
          ? "too-many"
          : fitting.length < added.length
            ? "too-large"
            : undefined,
      );
      if (accepted.length === 0) return;
      const entries = accepted.map((file) => ({
        key: crypto.randomUUID(),
        file,
      }));
      setItems((current) => [
        ...current,
        ...entries.map(({ key, file }) => ({
          key,
          name: file.name,
          size: file.size,
          status: "uploading" as const,
          attachment: undefined,
        })),
      ]);
      setFiles((current) => {
        const next = new Map(current);
        for (const { key, file } of entries) next.set(key, file);
        return next;
      });
      for (const { key, file } of entries) upload(key, file);
    },
    [items.length, upload],
  );

  const restore = useCallback((attachments: readonly AttachmentDto[]) => {
    setItems((current) => {
      const known = new Set(current.map((item) => item.attachment?.id));
      const restored = attachments
        .filter((attachment) => !known.has(attachment.id))
        .map((attachment) => ({
          key: crypto.randomUUID(),
          name: attachment.name,
          size: attachment.size,
          status: "done" as const,
          attachment,
        }));
      return [...current, ...restored].slice(0, ATTACHMENTS_PER_MESSAGE);
    });
  }, []);

  const remove = useCallback((key: string) => {
    setItems((current) => current.filter((item) => item.key !== key));
    setFiles((current) => {
      const next = new Map(current);
      next.delete(key);
      return next;
    });
    setProblem(undefined);
  }, []);

  const retry = useCallback(
    (key: string) => {
      const file = files.get(key);
      if (file !== undefined) upload(key, file);
    },
    [files, upload],
  );

  const clear = useCallback(() => {
    setItems([]);
    setFiles(new Map());
    setProblem(undefined);
  }, []);

  const uploaded = useCallback(
    () =>
      items.flatMap((item) =>
        item.status === "done" && item.attachment !== undefined
          ? [item.attachment]
          : [],
      ),
    [items],
  );

  return {
    items,
    problem,
    uploading: items.some((item) => item.status === "uploading"),
    failed: items.some((item) => item.status === "failed"),
    add,
    restore,
    remove,
    retry,
    clear,
    uploaded,
  };
}
