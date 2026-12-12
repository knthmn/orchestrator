import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { ConfirmDialog, FormDialog } from "@/components/page/FormDialog";
import { TextField } from "@/components/page/TextField";
import { AgentTag, AGENT_TAG_MAX_LENGTH } from "@/definitions/agent.defn";
import { orpc } from "@/lib/orpc";

export type TagAction = { tag: string; kind: "rename" | "delete" };

export function TagDialog({
  action: { tag, kind },
  onClose,
  onSaved,
}: {
  action: TagAction;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useLingui();
  const [name, setName] = useState(tag);
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const rename = useMutation(
    orpc.agents.renameTag.mutationOptions({ onSuccess: onSaved }),
  );
  const remove = useMutation(
    orpc.agents.deleteTag.mutationOptions({ onSuccess: onSaved }),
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
