import { useLingui } from "@lingui/react/macro";
import { InfoIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { FormDialog } from "@/components/page/FormDialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { MultiSelect } from "@/components/ui/searchable-select";
import type { AgentDto } from "@/definitions/agent.defn";
import type { GrantRecipient } from "@/definitions/grant.defn";
import type { ScopeDto } from "@/definitions/scope.defn";

import {
  parseRecipient,
  recipientOptions,
  type RecipientValue,
} from "./recipientOptions";

export function AddAccessDialog({
  title,
  agents,
  scopes,
  granted,
  warning,
  extraFields,
  isPending,
  error,
  onSubmit,
  onClose,
}: {
  title: string;
  agents: Pick<
    AgentDto,
    "id" | "name" | "role" | "kind" | "scopeId" | "archivedAt"
  >[];
  scopes: Pick<ScopeDto, "id" | "name" | "color">[];
  granted: Set<RecipientValue>;
  warning?: ReactNode;
  extraFields?: ReactNode;
  isPending: boolean;
  error?: string | undefined;
  onSubmit: (recipients: GrantRecipient[]) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const [value, setValue] = useState<RecipientValue[]>([]);
  const options = recipientOptions({
    agents,
    scopes,
    labels: {
      scopes: t`Scopes`,
      agentCount: (count) =>
        count === 0
          ? t`No agents yet`
          : count === 1
            ? t`1 agent`
            : t`${count} agents`,
      granted: t`has access`,
    },
  })(granted);
  return (
    <FormDialog
      title={title}
      submitLabel={t`Add access`}
      submitDisabled={value.length === 0}
      isPending={isPending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        onSubmit(value.map(parseRecipient));
      }}
    >
      <Field>
        <FieldLabel htmlFor={id}>{t`Scopes and agents`}</FieldLabel>
        <MultiSelect
          id={id}
          variant="field"
          label={t`Scopes and agents`}
          options={options}
          value={value}
          onValueChange={setValue}
          searchPlaceholder={t`Search scopes and agents`}
          placeholder={t`Choose scopes or agents`}
        />
      </Field>
      {extraFields}
      {warning === undefined ? null : (
        <p className="flex gap-2 text-sm text-muted-foreground">
          <InfoIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{warning}</span>
        </p>
      )}
    </FormDialog>
  );
}
