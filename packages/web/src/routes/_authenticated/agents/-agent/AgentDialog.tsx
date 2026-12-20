import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError, isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";

import { AgentTagsEditor } from "@/components/agent-tags/AgentTagsEditor";
import { AgentAvatar } from "@/components/agent/AgentAvatar";
import { useAgentKindLabels } from "@/components/agent/agentKindLabels";
import { Fact, Facts } from "@/components/page/Facts";
import { FormDialog } from "@/components/page/FormDialog";
import {
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScopePicker } from "@/components/ui/scope-picker";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Textarea } from "@/components/ui/textarea";
import {
  AGENT_INSTRUCTIONS_MAX_LENGTH,
  AGENT_NAME_MAX_LENGTH,
  AGENT_ROLE_MAX_LENGTH,
  type AgentDto,
  AgentKind,
  ViewLevel,
} from "@/definitions/agent.defn";
import { usePoolNames } from "@/hooks/usePoolNames";
import { useViewLevelLabels } from "@/hooks/useViewLevelLabels";
import { orpc } from "@/lib/orpc";
import { sortedScopes } from "@/lib/scopes";

type Draft = {
  name: string;
  role: string;
  kind: AgentKind;
  tags: string[];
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
  defaultScopeSlug,
  onClose,
  onSaved,
}: {
  agent?: AgentDto | undefined;
  defaultScopeSlug?: string | undefined;
  onClose: () => void;
  onSaved?: (agent: AgentDto) => void;
}) {
  const { t, i18n } = useLingui();
  const { pools, query: poolsQuery } = usePoolNames();
  const viewLevelName = useViewLevelLabels();
  const kindLabels = useAgentKindLabels();
  const queryClient = useQueryClient();
  const [originalTags] = useState(() => agent?.tags ?? []);
  const [draft, setDraft] = useState<Draft>(() => ({
    name: agent?.name ?? "",
    role: agent?.role ?? "",
    kind: agent?.kind ?? "general",
    tags: originalTags,
    instructions: agent?.instructions ?? "",
    poolId: agent?.poolId ?? "",
    viewLevel: agent?.viewLevel ?? "team",
    scopeId: agent?.scopeId ?? "",
  }));
  const suggestions = useQuery(orpc.agents.listTags.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const firstScope = sortedScopes(scopes.data?.scopes ?? [])[0];
  const scopeId =
    draft.scopeId === ""
      ? (scopes.data?.scopes.find((scope) => scope.slug === defaultScopeSlug)
          ?.id ?? firstScope?.id)
      : draft.scopeId;
  const scopeColor = scopes.data?.scopes.find(
    (item) => item.id === (agent?.scopeId ?? scopeId),
  )?.color;
  const poolId =
    draft.poolId === ""
      ? pools.find((pool) => pool.isDefault)?.id
      : draft.poolId;
  const [errors, setErrors] = useState<FieldErrors>({});
  const nameInput = useRef<HTMLInputElement>(null);
  const roleInput = useRef<HTMLInputElement>(null);
  const instructionsInput = useRef<HTMLTextAreaElement>(null);
  const poolField = useRef<HTMLDivElement>(null);
  const ids = {
    name: useId(),
    nameError: useId(),
    role: useId(),
    roleError: useId(),
    roleHint: useId(),
    pool: useId(),
    poolError: useId(),
    kind: useId(),
    kindHint: useId(),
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
  const taken =
    nameTaken && isDefinedError(save.error) && save.error.code === "NAME_TAKEN"
      ? save.error.data
      : undefined;
  const takenScope =
    taken === undefined
      ? undefined
      : (scopes.data?.scopes.find((item) => item.slug === taken.scope)?.name ??
        taken.scope);
  const takenName = taken?.name;
  const nameError =
    errors.name ??
    (takenScope === undefined
      ? nameTaken
        ? t`Another agent in this scope already has this name. Choose another name.`
        : undefined
      : t`${takenScope} already has an agent named ${takenName}.`);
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
    if (
      save.isPending ||
      (agent === undefined && !scopes.isSuccess) ||
      !poolsQuery.isSuccess
    )
      return;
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
      kind: draft.kind,
      instructions: draft.instructions,
      poolId,
      viewLevel: draft.viewLevel,
    };
    if (agent === undefined) {
      create.mutate({ ...values, scopeId, tags: draft.tags });
    } else {
      const tagsChanged =
        draft.tags.length !== originalTags.length ||
        draft.tags.some((tag) => !originalTags.includes(tag));
      update.mutate({
        agentId: agent.id,
        ...values,
        ...(tagsChanged ? { tags: draft.tags } : {}),
      });
    }
  };

  return (
    <FormDialog
      title={agent === undefined ? t`Create agent` : t`Edit ${agentName}`}
      submitLabel={agent === undefined ? t`Create agent` : t`Save agent`}
      onClose={onClose}
      onSubmit={submit}
      isPending={save.isPending}
      error={otherError}
    >
      <div className="max-h-[65svh] space-y-5 overflow-y-auto px-1 pb-1">
        {agent === undefined ? null : (
          <p className="text-sm text-muted-foreground">
            {agent.archivedAt !== null ? (
              <Trans>
                The agent stays archived. Changes apply when it is revived.
              </Trans>
            ) : (
              <Trans>
                Changes apply from the next model request of the agent.
              </Trans>
            )}
          </p>
        )}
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
              setDraft((current) => ({ ...current, name: event.target.value }));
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
              setDraft((current) => ({ ...current, role: event.target.value }));
            }}
          />
          <FieldDescription id={ids.roleHint}>
            <Trans>
              One line of up to {roleLimit} characters, for example: Implementer
              for the web app.
            </Trans>
          </FieldDescription>
          {errors.role === undefined ? null : (
            <FieldError id={ids.roleError}>{errors.role}</FieldError>
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.kind}>
            <Trans>Kind</Trans>
          </FieldLabel>
          <SearchableSelect<AgentKind>
            required
            label={t`Kind`}
            searchPlaceholder={t`Search kinds`}
            id={ids.kind}
            aria-describedby={ids.kindHint}
            value={draft.kind}
            options={AgentKind.options.map((kind) => ({
              value: kind,
              label: kindLabels[kind].label,
              description: kindLabels[kind].meaning,
              leading: <AgentAvatar kind={kind} color={scopeColor} size={20} />,
            }))}
            onValueChange={(kind) => {
              setDraft((current) => ({ ...current, kind }));
            }}
          />
          <FieldDescription id={ids.kindHint}>
            <Trans>What the agent does. Its scope sets the color.</Trans>
          </FieldDescription>
        </Field>
        <div className="space-y-2">
          <AgentTagsEditor
            value={draft.tags}
            onChange={(tags) => {
              setDraft((current) => ({ ...current, tags }));
            }}
            suggestions={suggestions.data ?? []}
          />
          {suggestions.isPending ? (
            <SkeletonRows rows={1} label={t`Loading tag suggestions`} />
          ) : suggestions.isError ? (
            <InlineError
              message={t`Tag suggestions could not be loaded.`}
              isRetrying={suggestions.isFetching}
              onRetry={() => {
                void suggestions.refetch();
              }}
            />
          ) : null}
        </div>
        {agent === undefined ? null : (
          <Facts>
            <Fact label={t`Created by`}>
              {agent.createdByAgentId === null ? (
                <Trans>None</Trans>
              ) : (
                <CreatorLink agentId={agent.createdByAgentId} />
              )}
            </Fact>
          </Facts>
        )}
        {agent === undefined ? (
          <Field>
            <FieldLabel htmlFor={ids.scope}>
              <Trans>Scope</Trans>
            </FieldLabel>
            <ScopePicker
              scopes={scopes.data?.scopes ?? []}
              id={ids.scope}
              value={scopeId ?? null}
              disabled={!scopes.isSuccess}
              onValueChange={(value) => {
                setDraft((current) => ({ ...current, scopeId: value }));
              }}
            />
            {scopes.isPending ? (
              <SkeletonRows rows={1} label={t`Loading scopes`} />
            ) : scopes.isError ? (
              <ErrorState
                message={<Trans>The scopes could not be loaded.</Trans>}
                onRetry={() => {
                  void scopes.refetch();
                }}
                isRetrying={scopes.isFetching}
              />
            ) : null}
          </Field>
        ) : null}
        <Field ref={poolField} data-invalid={poolMissing}>
          <FieldLabel htmlFor={ids.pool}>
            <Trans>Model pool</Trans>
          </FieldLabel>
          <SearchableSelect
            required
            label={t`Model pool`}
            id={ids.pool}
            value={poolId ?? null}
            disabled={!poolsQuery.isSuccess}
            aria-invalid={poolMissing}
            aria-describedby={poolMissing ? ids.poolError : undefined}
            options={pools.map((pool) => ({
              value: pool.id,
              label: pool.name,
            }))}
            onValueChange={(value) => {
              setDraft((current) => ({ ...current, poolId: value }));
              if (poolMissing) save.reset();
            }}
          />
          {poolMissing ? (
            <FieldError id={ids.poolError}>
              <Trans>This pool no longer exists. Choose another pool.</Trans>
            </FieldError>
          ) : null}
          {poolsQuery.isPending ? (
            <SkeletonRows rows={1} label={t`Loading pools`} />
          ) : poolsQuery.isError ? (
            <ErrorState
              message={<Trans>The pools could not be loaded.</Trans>}
              onRetry={() => {
                void poolsQuery.refetch();
              }}
              isRetrying={poolsQuery.isFetching}
            />
          ) : null}
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.viewLevel}>
            <Trans>Default view</Trans>
          </FieldLabel>
          <SearchableSelect<ViewLevel>
            search={false}
            required
            label={t`Default view`}
            id={ids.viewLevel}
            aria-describedby={ids.viewLevelHint}
            value={draft.viewLevel}
            options={ViewLevel.options.map((level) => ({
              value: level,
              label: viewLevelName(level),
            }))}
            onValueChange={(viewLevel) => {
              setDraft((current) => ({ ...current, viewLevel }));
            }}
          />
          <FieldDescription id={ids.viewLevelHint}>
            <Trans>
              What the desk shows until someone picks another view in their
              browser. People shows messages from people and replies, Team adds
              messages from agents, triggers and integrations, and All adds the
              agent&rsquo;s narration and tool calls.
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
              setDraft((current) => ({
                ...current,
                instructions: event.target.value,
              }));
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
      </div>
    </FormDialog>
  );
}

function CreatorLink({ agentId }: { agentId: string }) {
  const { t } = useLingui();
  const creator = useQuery(
    orpc.agents.get.queryOptions({ input: { agentId } }),
  );
  if (creator.isPending)
    return <SkeletonRows rows={1} label={t`Loading creator`} />;
  return (
    <>
      {creator.data === undefined ? null : (
        <Link
          to="/agents/$agentId"
          params={{ agentId }}
          className="underline underline-offset-4"
        >
          {creator.data.name}
        </Link>
      )}
      {creator.isError ? (
        <InlineError
          message={t`The creator could not be loaded.`}
          isRetrying={creator.isFetching}
          onRetry={() => {
            void creator.refetch();
          }}
        />
      ) : null}
    </>
  );
}
