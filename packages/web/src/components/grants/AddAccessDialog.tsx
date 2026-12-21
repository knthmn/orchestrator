import { useLingui } from "@lingui/react/macro";
import { InfoIcon } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";

import { FormDialog } from "@/components/page/FormDialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { MultiSelect } from "@/components/ui/searchable-select";
import type { AgentDto } from "@/definitions/agent.defn";
import type { GrantRecipient } from "@/definitions/grant.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";

import {
  parseRecipient,
  recipientOptions,
  type RecipientValue,
} from "./recipientOptions";

export function AddAccessDialog({
  title,
  agents,
  scopes,
  triggers,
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
  triggers?: Pick<TriggerDto, "id" | "name">[] | undefined;
  granted: Set<RecipientValue>;
  warning?: ReactNode;
  extraFields?: ReactNode;
  isPending: boolean;
  error?: string | undefined;
  onSubmit: (recipients: GrantRecipient[]) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const id = useId();
  const [value, setValue] = useState<RecipientValue[]>([]);
  const [missing, setMissing] = useState(false);
  const picker = useRef<HTMLButtonElement>(null);
  const options = recipientOptions({
    i18n,
    agents,
    scopes,
    ...(triggers === undefined ? {} : { triggers }),
    labels: {
      scopes: t`Scopes`,
      triggers: t`Triggers made by people`,
      agentCount: (count) =>
        count === 0
          ? t`No agents yet`
          : count === 1
            ? t`1 agent`
            : t`${count} agents`,
      granted: t`has access`,
    },
  })(granted);
  const label = triggers === undefined ? t`Scopes and agents` : t`Recipients`;
  return (
    <FormDialog
      title={title}
      submitLabel={t`Add access`}
      isPending={isPending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        if (value.length === 0) {
          setMissing(true);
          picker.current?.focus();
          return;
        }
        onSubmit(value.map(parseRecipient));
      }}
    >
      <Field data-invalid={missing}>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <MultiSelect
          id={id}
          variant="field"
          label={label}
          options={options}
          unknownLabel={t`Agent unavailable`}
          value={value}
          onValueChange={(next) => {
            setValue(next);
            setMissing(false);
          }}
          searchPlaceholder={
            triggers === undefined
              ? t`Search scopes and agents`
              : t`Search scopes, agents and triggers`
          }
          placeholder={
            triggers === undefined
              ? t`Choose scopes or agents`
              : t`Choose scopes, agents or triggers`
          }
          triggerRef={picker}
          aria-invalid={missing}
          aria-describedby={missing ? `${id}-error` : undefined}
        />
        {missing ? (
          <FieldError id={`${id}-error`}>
            {triggers === undefined
              ? t`Choose at least one scope or agent.`
              : t`Choose at least one scope, agent or trigger.`}
          </FieldError>
        ) : null}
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
