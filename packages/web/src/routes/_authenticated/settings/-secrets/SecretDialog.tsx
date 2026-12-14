import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";

import { AgentAvatar } from "@/components/agent/AgentAvatar";
import { TableFooter } from "@/components/page/DataTable";
import {
  EmptyState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { ScopeDot } from "@/components/scope/ScopeDot";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { MultiAgentPicker } from "@/components/ui/agent-picker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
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
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { OptionSelect } from "@/components/ui/option-select";
import { RelativeTime } from "@/components/ui/relative-time";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import {
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_KEY_PATTERN,
  type SecretDto,
  type SecretGrantDto,
} from "@/definitions/secret.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";
import { scopeOptionLabel, scopeTree } from "@/lib/scopeTree";
import { cascadingGrants } from "@/lib/secretGrants";

import {
  draftSecretReach,
  indexDraftScopes,
  indexDraftSecrets,
} from "./draftSecretReach";
import { EligibilityField } from "./EligibilityField";
import { NewSecretScopes } from "./NewSecretScopes";

const emptySecrets: SecretDto[] = [];

export function SecretDialog({
  secret,
  defaultScopeId,
  existingSecrets = emptySecrets,
  triggers = [],
  agents,
  scopes,
  onSaved,
  onClose,
}: {
  secret?: SecretDto | undefined;
  existingSecrets?: SecretDto[];
  triggers?: TriggerDto[];
  defaultScopeId?: string | undefined;
  agents: AgentDto[];
  scopes: ScopeDto[];
  onSaved: (key: string) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [key, setKey] = useState(secret?.key ?? "");
  const [description, setDescription] = useState(secret?.description ?? "");
  const [agentIds, setAgentIds] = useState<string[]>(secret?.agentIds ?? []);
  const [scopeId, setScopeId] = useState(
    secret?.scopeId ??
      defaultScopeId ??
      scopes.find((scope) => scope.parentId === null)?.id ??
      "",
  );
  const [includeChildScopes, setIncludeChildScopes] = useState(
    secret?.includeChildScopes ?? false,
  );
  const scopeIndex = useMemo(() => indexDraftScopes(scopes), [scopes]);
  const secretIndex = useMemo(
    () => indexDraftSecrets(existingSecrets),
    [existingSecrets],
  );
  const sameKey = secretIndex.get(key.trim());
  const reach = useMemo(
    () => draftSecretReach(scopeIndex, sameKey, scopeId, includeChildScopes),
    [scopeIndex, sameKey, scopeId, includeChildScopes],
  );
  const scopeOptions = useMemo(
    () =>
      scopeTree(scopes).map((node) => ({
        value: node.scope.id,
        label: scopeOptionLabel(node),
        leading: <ScopeDot color={node.scope.color} />,
      })),
    [scopes],
  );
  const grantable = new Set(
    reach
      .filter((item) => item.eligible && !item.nearer)
      .map((item) => item.scope.id),
  );
  const allowedAgents = agents.filter(
    (agent) =>
      grantable.has(agent.scopeId) || secret?.agentIds.includes(agent.id),
  );
  const draft = {
    scopeId,
    key: key.trim(),
    includeChildScopes,
    agentIds: agentIds.filter((id) =>
      allowedAgents.some((agent) => agent.id === id),
    ),
  };
  const checkDraft =
    secret === undefined &&
    scopeId !== "" &&
    SECRET_KEY_PATTERN.test(draft.key);
  const createPreview = useQuery(
    orpc.secrets.previewCreate.queryOptions({
      input: draft,
      enabled: checkDraft,
    }),
  );
  const [showArchived, setShowArchived] = useState(false);
  const [keyInvalid, setKeyInvalid] = useState(false);
  const [descriptionInvalid, setDescriptionInvalid] = useState(false);
  const ids = {
    scope: useId(),
    key: useId(),
    keyHint: useId(),
    keyError: useId(),
    description: useId(),
    descriptionError: useId(),
  };

  const onSuccess = async ({ key: savedKey }: SecretDto) => {
    await queryClient.invalidateQueries({ queryKey: orpc.secrets.key() });
    onSaved(savedKey);
    onClose();
  };
  const create = useMutation(
    orpc.secrets.create.mutationOptions({ onSuccess }),
  );
  const update = useMutation(
    orpc.secrets.update.mutationOptions({ onSuccess }),
  );
  const save = secret === undefined ? create : update;

  const stale =
    create.isError &&
    isDefinedError(create.error) &&
    create.error.code === "STALE_PREVIEW";
  const previewReady =
    createPreview.isSuccess && !createPreview.isFetching && !stale;
  const keyTaken =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "KEY_TAKEN";
  const keyError = keyInvalid
    ? t`Enter a key of 1 to 64 letters, digits, dots, dashes or underscores.`
    : keyTaken
      ? t`Another secret in this scope already has this key. Choose another key.`
      : undefined;
  const maxDescription = SECRET_DESCRIPTION_MAX_LENGTH;
  const descriptionError = descriptionInvalid
    ? t`Enter a description of at most ${maxDescription} characters.`
    : undefined;
  const otherError =
    save.isError && !keyTaken && !stale
      ? t`The secret could not be saved. Try again.`
      : undefined;

  const submit = () => {
    const trimmedKey = key.trim();
    const trimmedDescription = description.trim();
    const badKey = secret === undefined && !SECRET_KEY_PATTERN.test(trimmedKey);
    const badDescription = trimmedDescription.length > maxDescription;
    setKeyInvalid(badKey);
    setDescriptionInvalid(badDescription);
    if (badKey || badDescription) return;
    if (secret === undefined) {
      if (!previewReady) return;
      create.mutate({
        ...draft,
        previewToken: createPreview.data.previewToken,
        description: trimmedDescription,
      });
    } else {
      update.mutate({
        secretId: secret.id,
        description: trimmedDescription,
        grant: agentIds.filter((id) => !secret.agentIds.includes(id)),
        revoke: secret.agentIds.filter((id) => !agentIds.includes(id)),
      });
    }
  };

  const secretKey = secret?.key ?? "";
  const revoked = secret?.agentIds.filter((id) => !agentIds.includes(id)) ?? [];
  const cascading = cascadingGrants(secret?.grants ?? [], revoked);
  const cascadingIds = new Set(cascading.map((grant) => grant.id));
  const lostAgents = new Set(
    cascading
      .filter(
        (grant) =>
          !secret?.grants.some(
            (other) =>
              other.agentId === grant.agentId && !cascadingIds.has(other.id),
          ),
      )
      .map((grant) => grant.agentId),
  );
  const count = cascading.length;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {secret === undefined ? t`New secret` : t`Edit ${secretKey}`}
          </DialogTitle>
          <DialogDescription>
            <Trans>Choose which agents can use this secret.</Trans>
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <form
            id="secret-form"
            className="space-y-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            {secret === undefined ? (
              <Field>
                <FieldLabel htmlFor={ids.scope}>
                  <Trans>Scope</Trans>
                </FieldLabel>
                <OptionSelect
                  id={ids.scope}
                  value={scopeId}
                  options={scopeOptions}
                  onValueChange={(value) => {
                    setScopeId(value);
                    setAgentIds([]);
                    save.reset();
                  }}
                />
              </Field>
            ) : null}
            {secret === undefined ? (
              <Field data-invalid={keyError !== undefined}>
                <FieldLabel htmlFor={ids.key}>
                  <Trans>Key</Trans>
                </FieldLabel>
                <Input
                  id={ids.key}
                  value={key}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={keyError !== undefined}
                  aria-describedby={
                    keyError === undefined
                      ? ids.keyHint
                      : `${ids.keyHint} ${ids.keyError}`
                  }
                  onChange={(event) => {
                    setKey(event.target.value);
                    save.reset();
                  }}
                />
                <FieldDescription id={ids.keyHint}>
                  <Trans>
                    For example github or notion. The key cannot change later.
                  </Trans>
                </FieldDescription>
                {keyError === undefined ? null : (
                  <FieldError id={ids.keyError}>{keyError}</FieldError>
                )}
              </Field>
            ) : null}
            <Field data-invalid={descriptionError !== undefined}>
              <FieldLabel htmlFor={ids.description}>
                <Trans>Description</Trans>
              </FieldLabel>
              <Input
                id={ids.description}
                value={description}
                autoComplete="off"
                aria-invalid={descriptionError !== undefined}
                aria-describedby={
                  descriptionError === undefined
                    ? undefined
                    : ids.descriptionError
                }
                onChange={(event) => {
                  setDescription(event.target.value);
                }}
              />
              <FieldDescription>
                <Trans>
                  Describe what this credential is for. Do not enter its value
                  here.
                </Trans>
              </FieldDescription>
              {descriptionError === undefined ? null : (
                <FieldError id={ids.descriptionError}>
                  {descriptionError}
                </FieldError>
              )}
            </Field>
            {secret === undefined ? (
              <EligibilityField
                includeChildren={includeChildScopes}
                onChange={(next) => {
                  setIncludeChildScopes(next);
                  if (!next)
                    setAgentIds((ids) =>
                      ids.filter((id) =>
                        agents.some(
                          (agent) =>
                            agent.id === id && agent.scopeId === scopeId,
                        ),
                      ),
                    );
                }}
              />
            ) : null}
            {secret === undefined ? (
              <NewSecretScopes
                scopes={scopes}
                reach={reach}
                agents={agents}
                triggers={triggers}
                selected={draft.agentIds}
                displaced={createPreview.data?.displacedAgentIds ?? []}
                includeChildScopes={includeChildScopes}
              />
            ) : null}
            {checkDraft && createPreview.isPending ? (
              <SkeletonRows label={t`Checking affected recipients`} rows={1} />
            ) : null}
            {checkDraft && (createPreview.isError || stale) ? (
              <InlineError
                message={
                  stale
                    ? t`Access changed. Check the updated preview before saving.`
                    : t`Grant eligibility could not be checked.`
                }
                onRetry={() => {
                  create.reset();
                  void createPreview.refetch();
                }}
                isRetrying={createPreview.isFetching}
              />
            ) : null}
            <FieldSet>
              <FieldLegend variant="label">
                <Trans>Agents that can use it</Trans>
              </FieldLegend>
              <FieldDescription>
                {includeChildScopes ? (
                  <Trans>
                    Only agents in this scope or below can be selected.
                  </Trans>
                ) : (
                  <Trans>Only agents in this scope can be selected.</Trans>
                )}
              </FieldDescription>
              <MultiAgentPicker
                agents={allowedAgents.filter(
                  (agent) => !lostAgents.has(agent.id),
                )}
                scopes={scopes}
                label={t`Agents that can use it`}
                value={agentIds.filter(
                  (id) =>
                    allowedAgents.some((agent) => agent.id === id) &&
                    !lostAgents.has(id),
                )}
                showArchived={showArchived}
                onShowArchivedChange={setShowArchived}
                onValueChange={(selected) => {
                  setAgentIds((current) => [
                    ...selected,
                    ...current.filter((id) => lostAgents.has(id)),
                  ]);
                }}
              />
            </FieldSet>
            {otherError === undefined ? null : (
              <p role="alert" className="text-sm text-destructive">
                {otherError}
              </p>
            )}
          </form>
          {secret === undefined ? null : (
            <GrantHistory
              secret={secret}
              agents={agents}
              scopes={scopes}
              removedGrantIds={cascadingIds}
            />
          )}
        </DialogBody>
        {count === 0 ? null : (
          <p role="alert" className="text-sm text-destructive">
            <Plural
              value={count}
              one="Saving also removes # passed-on grant."
              other="Saving also removes # passed-on grants."
            />
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="submit"
            form="secret-form"
            disabled={checkDraft && !previewReady}
            isPending={save.isPending}
          >
            {secret === undefined ? (
              <Trans>Create secret</Trans>
            ) : (
              <Trans>Save secret</Trans>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function GrantHistory({
  secret,
  agents,
  scopes,
  removedGrantIds,
}: {
  secret: SecretDto;
  agents: AgentDto[];
  scopes: ScopeDto[];
  removedGrantIds: Set<string>;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string>();
  const contentId = useId();
  const detailsRef = useRef<HTMLElement>(null);
  const originRef = useRef<HTMLButtonElement | null>(null);
  const recipientsRef = useRef<HTMLHeadingElement>(null);
  const scopeOrder = new Map(
    scopeTree(scopes).map(({ scope }, index) => [scope.id, index]),
  );
  const recipientIds = [
    ...new Set([
      ...secret.agentIds,
      ...secret.grants.map((grant) => grant.agentId),
    ]),
  ];
  const recipients = recipientIds
    .map((id) => {
      const agent = agents.find((item) => item.id === id);
      return {
        id,
        agent,
        name: agent?.name ?? id,
        grants: secret.grants.filter((grant) => grant.agentId === id),
      };
    })
    .toSorted((a, b) => {
      return (
        (scopeOrder.get(a.agent?.scopeId ?? "") ?? Number.MAX_SAFE_INTEGER) -
          (scopeOrder.get(b.agent?.scopeId ?? "") ?? Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name)
      );
    });
  const search = query.trim().toLocaleLowerCase();
  const filtered = recipients.filter(({ agent, name, grants }) => {
    const scope = scopes.find((item) => item.id === agent?.scopeId);
    const issuers = grants.map(
      (grant) =>
        agents.find((item) => item.id === grant.grantedByAgentId)?.name ??
        grant.grantedByName ??
        "",
    );
    return [name, scope?.name ?? "", ...issuers]
      .join(" ")
      .toLocaleLowerCase()
      .includes(search);
  });
  const currentPage = Math.min(
    page,
    Math.max(1, Math.ceil(filtered.length / 20)),
  );
  const visible = filtered.slice((currentPage - 1) * 20, currentPage * 20);
  const count = recipients.length;
  const selected = recipients.find((recipient) => recipient.id === selectedId);
  const selectedName = selected?.name ?? "";
  const groupIds = [...new Set(visible.map(({ agent }) => agent?.scopeId))];
  return (
    <div className="border-t pt-3">
      <Button
        type="button"
        variant="ghost"
        className="max-w-full whitespace-normal pointer-coarse:min-h-11"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => {
          setOpen((current) => !current);
        }}
      >
        {open ? (
          <ChevronDownIcon aria-hidden />
        ) : (
          <ChevronRightIcon aria-hidden />
        )}
        <Trans>Grant history</Trans>
        <span className="text-muted-foreground tabular-nums">{count}</span>
      </Button>
      {open ? (
        <div id={contentId} className="mt-3 space-y-3">
          <ListToolbar>
            <ListSearch
              value={query}
              label={t`Search grant history`}
              placeholder={t`Search recipients or issuers`}
              onChange={(value) => {
                setQuery(value);
                setPage(1);
                setSelectedId(undefined);
              }}
            />
          </ListToolbar>
          <h3
            ref={recipientsRef}
            tabIndex={-1}
            className="text-sm font-medium outline-none"
          >
            <Trans>Grant recipients</Trans>
          </h3>
          {visible.length === 0 ? (
            <EmptyState
              title={t`No matching recipients`}
              description={t`Change the search to see grant history.`}
            />
          ) : (
            <div className="space-y-4">
              {groupIds.map((scopeId) => {
                const scope = scopes.find((item) => item.id === scopeId);
                const scopeName = scope?.name ?? t`Unavailable scope`;
                const group = visible.filter(
                  ({ agent }) => agent?.scopeId === scopeId,
                );
                const missingHistory = group.some(
                  ({ grants }) =>
                    grants.length === 0 ||
                    grants.some(
                      (grant) =>
                        grant.grantedAt === null ||
                        (grant.grantedByAgentId === null &&
                          grant.grantedByName === null),
                    ),
                );
                return (
                  <section key={scopeId ?? "unknown"} aria-label={scopeName}>
                    <h3 className="text-xs font-medium text-muted-foreground">
                      {scope === undefined ? (
                        scopeName
                      ) : (
                        <ScopeLink scope={scope} />
                      )}
                    </h3>
                    {missingHistory ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        <Trans>
                          Some grants have no recorded issuer or date.
                        </Trans>
                      </p>
                    ) : null}
                    <ul
                      aria-label={t`Grant recipients`}
                      className="mt-2 divide-y border-y"
                    >
                      {group.map(({ id, agent, name, grants }) => {
                        const first = grants[0];
                        const issuer =
                          agents.find(
                            (item) => item.id === first?.grantedByAgentId,
                          )?.name ?? first?.grantedByName;
                        const sourceCount = grants.length;
                        const source =
                          sourceCount > 1
                            ? t`${sourceCount} grant sources`
                            : issuer == null
                              ? t`View grant details`
                              : t`Granted by ${issuer}`;
                        return (
                          <li
                            key={id}
                            className="flex min-w-0 items-start gap-2 py-2"
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex min-w-0 items-center gap-2 text-sm">
                                {agent === undefined ? null : (
                                  <AgentAvatar
                                    kind={agent.kind}
                                    color={
                                      scopes.find(
                                        (scope) => scope.id === agent.scopeId,
                                      )?.color
                                    }
                                    size={20}
                                  />
                                )}
                                {agent === undefined ? (
                                  <span
                                    className="min-w-0 truncate font-mono"
                                    title={name}
                                  >
                                    {name}
                                  </span>
                                ) : (
                                  <Link
                                    to="/agents/$agentId"
                                    params={{ agentId: id }}
                                    className="inline-flex min-h-6 min-w-0 items-center truncate hover:underline pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                                    title={name}
                                  >
                                    {name}
                                  </Link>
                                )}
                              </div>
                              <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                                <span
                                  className="min-w-0 truncate"
                                  title={source}
                                >
                                  {source}
                                </span>
                                {grants.length !== 1 ||
                                first?.grantedAt == null ? null : (
                                  <span className="shrink-0">
                                    <RelativeTime date={first.grantedAt} />
                                  </span>
                                )}
                              </div>
                            </div>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              className="pointer-coarse:size-11"
                              aria-label={t`Grant details for ${name}`}
                              title={t`Grant details for ${name}`}
                              onClick={(event) => {
                                originRef.current = event.currentTarget;
                                setSelectedId(id);
                                requestAnimationFrame(() => {
                                  detailsRef.current?.focus();
                                });
                              }}
                            >
                              <ChevronRightIcon aria-hidden />
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}
          <TableFooter
            page={currentPage}
            pageSize={20}
            total={filtered.length}
            onPage={(value) => {
              setPage(value);
              setSelectedId(undefined);
              requestAnimationFrame(() => {
                recipientsRef.current?.focus();
              });
            }}
          />
          {selected === undefined ? null : (
            <section
              ref={detailsRef}
              tabIndex={-1}
              aria-label={t`Grant details for ${selectedName}`}
              className="space-y-2 border-t pt-3 outline-none"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="min-w-0 text-sm font-medium break-words">
                  {selected.name}
                </h3>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="pointer-coarse:min-h-11"
                  onClick={() => {
                    setSelectedId(undefined);
                    originRef.current?.focus();
                  }}
                >
                  <Trans>Close grant details</Trans>
                </Button>
              </div>
              {selected.grants.map((grant) => (
                <GrantRecord
                  key={grant.id}
                  grant={grant}
                  agents={agents}
                  removed={removedGrantIds.has(grant.id)}
                />
              ))}
              <FieldDescription>
                <Plural
                  value={selected.grants.length}
                  one="# recorded grant"
                  other="# recorded grants"
                />
              </FieldDescription>
              {cascadingGrants(secret.grants, [selected.id]).length ===
              0 ? null : (
                <FieldDescription>
                  <Plural
                    value={cascadingGrants(secret.grants, [selected.id]).length}
                    one="Passed on: # grant"
                    other="Passed on: # grants"
                  />
                </FieldDescription>
              )}
            </section>
          )}
        </div>
      ) : null}
    </div>
  );
}

function GrantRecord({
  grant,
  agents,
  removed,
}: {
  grant: SecretGrantDto;
  agents: AgentDto[];
  removed: boolean;
}) {
  const issuer = agents.find((agent) => agent.id === grant.grantedByAgentId);
  const name = issuer?.name ?? grant.grantedByName;
  const when = grant.grantedAt;
  const granter =
    issuer === undefined ? (
      name
    ) : (
      <Link
        to="/agents/$agentId"
        params={{ agentId: issuer.id }}
        className="underline-offset-4 hover:underline"
      >
        {name}
      </Link>
    );
  return (
    <FieldDescription className={removed ? "text-destructive" : undefined}>
      {name === null ? null : <Trans>Granted by {granter}</Trans>}
      {when === null ? null : (
        <>
          {" "}
          {"("}
          <RelativeTime date={when} />
          {")"}
        </>
      )}
      {removed ? (
        <>
          {" "}
          <Trans>Removed with its issuing grant</Trans>
        </>
      ) : null}
    </FieldDescription>
  );
}
