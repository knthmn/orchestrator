import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { ConfirmDialog, FormDialog } from "@/components/page/FormDialog";
import { TextField } from "@/components/page/TextField";
import {
  AgentTag,
  type AgentTagCountDto,
  AGENT_TAG_MAX_LENGTH,
} from "@/definitions/agent.defn";
import { orpc } from "@/lib/orpc";

export type TagAction = { tag: string; kind: "rename" | "delete" };

export function TagDialog({
  action: { tag, kind },
  knownTags,
  onClose,
  onSaved,
}: {
  action: TagAction;
  knownTags: readonly AgentTagCountDto[];
  onClose: () => void;
  onSaved: (kind: "delete" | "rename" | "merge") => Promise<void>;
}) {
  const { t } = useLingui();
  const [name, setName] = useState(tag);
  const [invalid, setInvalid] = useState(false);
  const [mergeTarget, setMergeTarget] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const rename = useMutation(
    orpc.agents.renameTag.mutationOptions({
      onSuccess: (_data, input) =>
        onSaved(input.allowMerge === true ? "merge" : "rename"),
      onError: (error, input) => {
        if (isDefinedError(error) && error.code === "TAG_MERGE_REQUIRED")
          setMergeTarget(input.to);
      },
    }),
  );
  const remove = useMutation(
    orpc.agents.deleteTag.mutationOptions({
      onSuccess: () => onSaved("delete"),
    }),
  );
  if (kind === "delete")
    return (
      <ConfirmDialog
        title={
          <span className="break-all">
            <Trans>Delete {tag}?</Trans>
          </span>
        }
        description={t`This removes the tag from every agent, including archived agents. Reports will no longer group those agents under this tag, even for past dates.`}
        confirmLabel={t`Delete tag`}
        isPending={remove.isPending}
        error={
          remove.isError
            ? t`The tag could not be deleted. Try again.`
            : undefined
        }
        onConfirm={() => {
          remove.mutate({ tag });
        }}
        onClose={() => {
          if (!remove.isPending) onClose();
        }}
      />
    );
  if (mergeTarget !== undefined)
    return (
      <ConfirmDialog
        title={
          <span className="break-all">
            <Trans>
              Merge {tag} into {mergeTarget}?
            </Trans>
          </span>
        }
        description={
          <span className="[overflow-wrap:anywhere]">
            <Trans>
              Agents with {tag} will use the existing tag {mergeTarget} instead,
              including archived agents. This combines their memberships in
              reports for all dates and cannot be undone.
            </Trans>
          </span>
        }
        confirmLabel={t`Merge tags`}
        isPending={rename.isPending}
        error={
          rename.isError && rename.variables?.allowMerge === true
            ? t`The tags could not be merged. Try again.`
            : undefined
        }
        onConfirm={() => {
          rename.mutate({ from: tag, to: mergeTarget, allowMerge: true });
        }}
        onClose={() => {
          if (!rename.isPending) {
            rename.reset();
            setMergeTarget(undefined);
          }
        }}
      />
    );
  return (
    <FormDialog
      title={
        <span className="break-all">
          <Trans>Rename {tag}</Trans>
        </span>
      }
      submitLabel={t`Rename tag`}
      isPending={rename.isPending}
      error={
        rename.isError ? t`The tag could not be renamed. Try again.` : undefined
      }
      onClose={() => {
        if (!rename.isPending) onClose();
      }}
      onSubmit={() => {
        const parsed = AgentTag.safeParse(name);
        if (!parsed.success) {
          setInvalid(true);
          input.current?.focus();
          return;
        }
        if (
          parsed.data !== tag &&
          knownTags.some((item) => item.tag === parsed.data)
        ) {
          setMergeTarget(parsed.data);
          return;
        }
        rename.mutate({ from: tag, to: parsed.data });
      }}
    >
      <TextField
        ref={input}
        label={t`New tag name`}
        hint={t`This changes the tag on every agent, including archived agents, and in reports for all dates.`}
        value={name}
        disabled={rename.isPending}
        autoComplete="off"
        spellCheck={false}
        error={
          invalid
            ? t`Enter a tag name of 1 to ${AGENT_TAG_MAX_LENGTH} characters using letters, digits, hyphens, underscores, colons or slashes.`
            : undefined
        }
        onChange={(event) => {
          setName(event.target.value);
          setInvalid(false);
          rename.reset();
        }}
      />
    </FormDialog>
  );
}
