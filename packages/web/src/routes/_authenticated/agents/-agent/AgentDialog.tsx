import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError, ORPCError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";

import { AgentIconSelect } from "@/components/agent/AgentIconSelect";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { OptionSelect } from "@/components/ui/option-select";
import { Textarea } from "@/components/ui/textarea";
import {
  AGENT_INSTRUCTIONS_MAX_LENGTH,
  AGENT_NAME_MAX_LENGTH,
  AGENT_ROLE_MAX_LENGTH,
  type AgentDto,
  type AgentIcon,
  ViewLevel,
} from "@/definitions/agent.defn";
import { usePoolNames } from "@/hooks/usePoolNames";
import { useViewLevelLabels } from "@/hooks/useViewLevelLabels";
import { orpc } from "@/lib/orpc";
import { scopeOptionLabel, scopeTree } from "@/lib/scopeTree";

type Draft = {
  name: string;
  role: string;
  icon: AgentIcon;
  instructions: string;
  poolId: string;
  viewLevel: ViewLevel;
  scopeId: string;
};

type FieldErrors = {
  [field in "name" | "role" | "instructions"]?: string | undefined;
};

export function AgentDialog({
  agent,
  onClose,
  onSaved,
}: {
  agent?: AgentDto | undefined;
  onClose: () => void;
  onSaved?: (agent: AgentDto) => void;
}) {
  const { t, i18n } = useLingui();
  const { pools, query: poolsQuery } = usePoolNames();
  const viewLevelName = useViewLevelLabels();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => ({
    name: agent?.name ?? "",
    role: agent?.role ?? "",
    icon: agent?.icon ?? "general",
    instructions: agent?.instructions ?? "",
    poolId: agent?.poolId ?? "",
    viewLevel: agent?.viewLevel ?? "team",
    scopeId: agent?.scopeId ?? "",
  }));
  const scopes = useQuery({
    ...orpc.scopes.list.queryOptions(),
    enabled: agent === undefined,
  });
  const scopeNodes = scopeTree(scopes.data?.scopes ?? []);
  const scopeId =
    draft.scopeId === "" ? scopeNodes[0]?.scope.id : draft.scopeId;
  const poolId = draft.poolId || pools.find((pool) => pool.isDefault)?.id || "";
  const [errors, setErrors] = useState<FieldErrors>({});
  const nameInput = useRef<HTMLInputElement>(null);
  const roleInput = useRef<HTMLInputElement>(null);
  const instructionsInput = useRef<HTMLTextAreaElement>(null);
  const poolField = useRef<HTMLDivElement>(null);
  const ids = {
    name: useId(),
    nameError: useId(),
    role: useId(),
    icon: useId(),
    roleError: useId(),
    roleHint: useId(),
    pool: useId(),
    poolError: useId(),
    viewLevel: useId(),
    viewLevelHint: useId(),
    scope: useId(),
    instructions: useId(),
    instructionsError: useId(),
    instructionsHint: useId(),
  };

  const onSuccess = async (saved: AgentDto) => {
    await queryClient.invalidateQueries({ queryKey: orpc.agents.key() });
    void queryClient.invalidateQueries({
      queryKey: orpc.modelPools.list.queryKey(),
    });
    onSaved?.(saved);
    onClose();
  };
  const onError = (error: unknown) => {
    if (
      error instanceof ORPCError &&
      error.defined &&
      error.code === "POOL_NOT_FOUND"
    ) {
      void queryClient.invalidateQueries({ queryKey: orpc.modelPools.key() });
    }
  };
  const create = useMutation(
    orpc.agents.create.mutationOptions({ onSuccess, onError }),
  );
  const update = useMutation(
    orpc.agents.update.mutationOptions({ onSuccess, onError }),
  );
  const save = agent === undefined ? create : update;

  const nameTaken =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "NAME_TAKEN";
  const nameError =
    errors.name ??
    (nameTaken
      ? t`Another agent already has this name. Choose another name.`
      : undefined);
  const poolMissing =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "POOL_NOT_FOUND";
  const otherError =
    save.isError && !nameTaken && !poolMissing
      ? t`The agent could not be saved. Try again.`
      : undefined;

  useEffect(() => {
    if (nameTaken) nameInput.current?.focus();
    else if (poolMissing)
      poolField.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [nameTaken, poolMissing]);

  const agentName = agent?.name ?? "";
  const formatNumber = (value: number) =>
    new Intl.NumberFormat(i18n.locale).format(value);
  const instructionsLength = formatNumber(draft.instructions.length);
  const nameLimit = formatNumber(AGENT_NAME_MAX_LENGTH);
  const roleLimit = formatNumber(AGENT_ROLE_MAX_LENGTH);
  const instructionsLimit = formatNumber(AGENT_INSTRUCTIONS_MAX_LENGTH);

  const submit = () => {
    const name = draft.name.trim();
    const role = draft.role.trim();
    const found: FieldErrors = {
      name:
        name === ""
          ? t`Enter a name for the agent.`
          : name.length > AGENT_NAME_MAX_LENGTH
            ? t`Shorten the name to ${nameLimit} characters or fewer.`
            : undefined,
      role:
        role.length > AGENT_ROLE_MAX_LENGTH
          ? t`Shorten the role to ${roleLimit} characters or fewer.`
          : undefined,
      instructions:
        draft.instructions.length > AGENT_INSTRUCTIONS_MAX_LENGTH
          ? t`Shorten the instructions to ${instructionsLimit} characters or fewer.`
          : undefined,
    };
    setErrors(found);
    const first =
      found.name !== undefined
        ? nameInput
        : found.role !== undefined
          ? roleInput
          : found.instructions !== undefined
            ? instructionsInput
            : undefined;
    if (first !== undefined) {
      first.current?.focus();
      return;
    }
    const values = {
      name,
      role,
      icon: draft.icon,
      instructions: draft.instructions,
      poolId: poolId || undefined,
      viewLevel: draft.viewLevel,
    };
    if (save.isPending) return;
    if (agent === undefined) create.mutate({ ...values, scopeId });
    else update.mutate({ agentId: agent.id, ...values });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {agent === undefined ? t`Create agent` : t`Edit ${agentName}`}
          </DialogTitle>
          <DialogDescription>
            {agent === undefined ? (
              <Trans>
                The agent gets its own desk, where messages to it land, and its
                own machine.
              </Trans>
            ) : agent.archivedAt !== null ? (
              <Trans>
                The agent stays archived. Changes apply when it is revived.
              </Trans>
            ) : (
              <Trans>
                Changes apply from the next model request of the agent.
              </Trans>
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          id="agent-form"
          className="space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Field data-invalid={nameError !== undefined}>
            <FieldLabel htmlFor={ids.name}>
              <Trans>Name</Trans>
            </FieldLabel>
            <Input
              id={ids.name}
              ref={nameInput}
              value={draft.name}
              autoComplete="off"
              aria-invalid={nameError !== undefined}
              aria-describedby={
                nameError === undefined ? undefined : ids.nameError
              }
              onChange={(event) => {
                setDraft({ ...draft, name: event.target.value });
                if (nameTaken) save.reset();
              }}
            />
            {agent === undefined ? (
              <FieldDescription>
                <Trans>
                  People see this name. You can change it at any time.
                </Trans>
              </FieldDescription>
            ) : null}
            {nameError === undefined ? null : (
              <FieldError id={ids.nameError}>{nameError}</FieldError>
            )}
          </Field>
          <Field data-invalid={errors.role !== undefined}>
            <FieldLabel htmlFor={ids.role}>
              <Trans>Role</Trans>
            </FieldLabel>
            <Input
              id={ids.role}
              ref={roleInput}
              value={draft.role}
              autoComplete="off"
              aria-invalid={errors.role !== undefined}
              aria-describedby={
                errors.role === undefined
                  ? ids.roleHint
                  : `${ids.roleHint} ${ids.roleError}`
              }
              onChange={(event) => {
                setDraft({ ...draft, role: event.target.value });
              }}
            />
            <FieldDescription id={ids.roleHint}>
              <Trans>
                One line of up to {roleLimit} characters, for example:
                Implementer for the web app.
              </Trans>
            </FieldDescription>
            {errors.role === undefined ? null : (
              <FieldError id={ids.roleError}>{errors.role}</FieldError>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.icon}>
              <Trans>Icon</Trans>
            </FieldLabel>
            <AgentIconSelect
              id={ids.icon}
              value={draft.icon}
              color={
                scopes.data?.scopes.find((scope) => scope.id === scopeId)?.color
              }
              onValueChange={(icon) => {
                setDraft({ ...draft, icon });
              }}
            />
          </Field>
          {agent === undefined ? (
            <Field>
              <FieldLabel htmlFor={ids.scope}>
                <Trans>Scope</Trans>
              </FieldLabel>
              <OptionSelect
                id={ids.scope}
                value={scopeId ?? ""}
                disabled={!scopes.isSuccess}
                options={scopeNodes.map((node) => ({
                  value: node.scope.id,
                  label: scopeOptionLabel(node),
                }))}
                onValueChange={(value) => {
                  setDraft({ ...draft, scopeId: value });
                }}
              />
              <FieldDescription>
                {scopes.isError ? (
                  <Trans>
                    The scopes could not be loaded. The agent goes into the root
                    scope.
                  </Trans>
                ) : (
                  <Trans>
                    The agent stays in this scope. Settings can move it.
                  </Trans>
                )}
              </FieldDescription>
            </Field>
          ) : null}
          <Field ref={poolField} data-invalid={poolMissing}>
            <FieldLabel htmlFor={ids.pool}>
              <Trans>Model pool</Trans>
            </FieldLabel>
            <OptionSelect
              id={ids.pool}
              value={poolId}
              disabled={!poolsQuery.isSuccess}
              aria-invalid={poolMissing}
              aria-describedby={poolMissing ? ids.poolError : undefined}
              options={pools.map((pool) => ({
                value: pool.id,
                label: pool.name,
              }))}
              onValueChange={(value) => {
                setDraft({ ...draft, poolId: value });
                if (poolMissing) save.reset();
              }}
            />
            {poolMissing ? (
              <FieldError id={ids.poolError}>
                <Trans>This pool no longer exists. Choose another pool.</Trans>
              </FieldError>
            ) : null}
            {poolsQuery.isError ? (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-2 text-sm"
              >
                <p>
                  <Trans>The pools could not be loaded.</Trans>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  isPending={poolsQuery.isFetching}
                  onClick={() => {
                    void poolsQuery.refetch();
                  }}
                >
                  <Trans>Retry</Trans>
                </Button>
              </div>
            ) : null}
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.viewLevel}>
              <Trans>Default view</Trans>
            </FieldLabel>
            <OptionSelect
              id={ids.viewLevel}
              aria-describedby={ids.viewLevelHint}
              value={draft.viewLevel}
              options={ViewLevel.options.map((level) => ({
                value: level,
                label: viewLevelName(level),
              }))}
              onValueChange={(viewLevel) => {
                setDraft({ ...draft, viewLevel });
              }}
            />
            <FieldDescription id={ids.viewLevelHint}>
              <Trans>
                What the desk shows until someone picks another view in their
                browser. People shows messages from people and replies, Team
                adds messages from agents, triggers and integrations, and All
                adds the agent&rsquo;s narration and tool calls.
              </Trans>
            </FieldDescription>
          </Field>
          <Field data-invalid={errors.instructions !== undefined}>
            <FieldLabel htmlFor={ids.instructions}>
              <Trans>Instructions</Trans>
            </FieldLabel>
            <Textarea
              id={ids.instructions}
              ref={instructionsInput}
              value={draft.instructions}
              rows={6}
              className="max-h-80"
              aria-invalid={errors.instructions !== undefined}
              aria-describedby={
                errors.instructions === undefined
                  ? ids.instructionsHint
                  : `${ids.instructionsHint} ${ids.instructionsError}`
              }
              onChange={(event) => {
                setDraft({ ...draft, instructions: event.target.value });
              }}
            />
            <FieldDescription id={ids.instructionsHint}>
              <Trans>
                {instructionsLength} of {instructionsLimit} characters
              </Trans>
            </FieldDescription>
            {errors.instructions === undefined ? null : (
              <FieldError id={ids.instructionsError}>
                {errors.instructions}
              </FieldError>
            )}
          </Field>
          {otherError === undefined ? null : (
            <p role="alert" className="text-sm text-destructive">
              {otherError}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button type="submit" form="agent-form" isPending={save.isPending}>
            {agent === undefined ? (
              <Trans>Create agent</Trans>
            ) : (
              <Trans>Save agent</Trans>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
